"""Builder decisions and safety, without network or model."""
import hashlib
import json
import os
import shutil
import tempfile
import unittest
import numpy as np
import soundfile as sf
import builder
import verify

ID = '6f098a40-5cb8-4df7-8342-40d6ec36a156'
AUDIO = {'path': f'drops/{ID}/audio.mp3', 'size': 10, 'etag': 'abc'}

class FakeDb:
    def __init__(self, drops, maps, audio=AUDIO):
        self._drops, self.maps, self.audio, self.uploads = drops, maps, audio, []
    def drops(self): return self._drops
    def audio_object(self, key): return self.audio
    def current_map(self, cid): return self.maps.get(cid)

class BuilderTests(unittest.TestCase):
    def test_versions_agree(self):
        self.assertEqual(builder.BUILDER_MAP_VERSION, verify.MAP_VERSION)

    def test_needs_build(self):
        current = {'version': verify.MAP_VERSION, 'audioEtag': 'abc', 'playback': 'original'}
        self.assertEqual(builder.needs_build({}, AUDIO, {'version': verify.MAP_VERSION, 'audioEtag': 'abc'}), builder.COPY_ONLY)
        self.assertIsNone(builder.needs_build({}, AUDIO, current))
        self.assertEqual(builder.needs_build({}, AUDIO, None), 'new drop')
        self.assertEqual(builder.needs_build({}, {**AUDIO, 'etag': 'new'}, current), 'audio replaced')
        self.assertEqual(builder.needs_build({}, AUDIO, {**current, 'version': 'old'}), 'new map version')
        self.assertEqual(builder.needs_build({}, AUDIO, {**current, 'requestedBpm': 90}), 'tempo corrected')
        self.assertIsNone(builder.needs_build({}, AUDIO, {**current, 'requestedBpm': 90, 'answeredBpm': 90}))
        self.assertEqual(builder.needs_build({}, AUDIO, {**current, 'requestedBpm': None, 'answeredBpm': 90}), 'tempo corrected')
        self.assertIsNone(builder.needs_build({}, None, None))  # audio not uploaded yet
        self.assertEqual(builder.needs_build({}, AUDIO, current, force=True), 'forced')
        # A failed ("no metronome") record for the same audio is not retried every run.
        self.assertIsNone(builder.needs_build({}, AUDIO, {**current, 'status': 'unverified', 'beats': []}))

    def test_plan_skips_unexpected_audio_paths(self):
        drops = [{'id': ID, 'title': 't', 'status': 'published', 'audio_storage_key': f'audio/drops/{ID}/audio.mp3'},
                 {'id': ID, 'title': 'odd', 'status': 'published', 'audio_storage_key': 'audio/other/x.mp3'},
                 {'id': '../../etc', 'title': 'bad', 'status': 'published', 'audio_storage_key': 'audio/drops/../x.mp3'}]
        work = builder.plan(FakeDb(drops, {}))
        self.assertEqual([w['title'] for w in work], ['t'])

    def test_only_writes_its_own_files_and_never_prints_key(self):
        db = builder.Supabase('https://x.supabase.co', 'sb_secret_TESTKEY')
        captured = {}
        class Resp:
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self): return b'{}'
        def fake_urlopen(req, timeout=None):
            captured['url'], captured['method'] = req.full_url, req.get_method(); return Resp()
        original = builder.urllib.request.urlopen
        builder.urllib.request.urlopen = fake_urlopen
        try:
            with tempfile.NamedTemporaryFile(delete=False) as f: f.write(b'x')
            db.upload_playback(ID, 'a'*32, f.name)
            self.assertEqual(captured['url'], f"https://x.supabase.co/storage/v1/object/audio/drops/{ID}/playback-{'a'*32}.mp3")
            for bad in ('', '../audio', 'A'*32, 'a'*32 + '/x'):
                with self.assertRaises(RuntimeError): db.upload_playback(ID, bad, f.name)
            db.upload_map(ID, {'beats': []})
        finally: builder.urllib.request.urlopen = original; os.unlink(f.name)
        self.assertEqual(captured['url'], f'https://x.supabase.co/storage/v1/object/beat-maps/{ID}.json')
        self.assertEqual(captured['method'], 'POST')
        with self.assertRaises(RuntimeError): db.upload_map('../audio/drops/x', {})
        self.assertNotIn('TESTKEY', repr(db.__dict__.get('url')))

    def test_playback_copy_keeps_time_and_reuses_the_map(self):
        sr, ticks = 44100, (1, 5, 9)
        x = np.zeros((10*sr, 2), 'float32')
        for t in ticks: x[t*sr:t*sr + 40] = .9
        with tempfile.TemporaryDirectory() as tmp:
            for label, args in (('16-bit', dict(subtype='PCM_16')), ('24-bit', dict(subtype='PCM_24')), ('float', dict(subtype='FLOAT'))):
                wav = os.path.join(tmp, 'audio.mp3')  # WAV data under an .mp3 name, as really happens
                sf.write(wav, x, sr, format='WAV', **args)
                with open(wav, 'rb') as f: etag = hashlib.md5(f.read()).hexdigest()
                saved = {}
                class Db:
                    def download_audio(self, path, target): shutil.copy(wav, target)
                    def upload_playback(self, cid, tag, file):
                        saved['tag'] = tag; saved['mp3'] = builder.is_mp3(file); saved['audio'], _ = sf.read(file, always_2d=True); saved['size'] = os.path.getsize(file)
                    def current_map(self, cid): return {'beats': [1, 2], 'requestedBpm': 90}  # corrected meanwhile
                    def upload_map(self, cid, record): saved['map'] = record
                def no_model(): raise AssertionError('the model must not run for a copy')
                drop = {'id': ID, 'title': 't', 'reason': builder.COPY_ONLY, 'current': {'beats': [1, 2]},
                        'audio': {'path': 'drops/x/audio.mp3', 'size': os.path.getsize(wav), 'etag': etag}}
                builder.build_one(Db(), no_model, drop, False)
                self.assertTrue(saved['mp3'], label); self.assertEqual(saved['tag'], etag)
                self.assertEqual(saved['map'], {'beats': [1, 2], 'playback': 'copy', 'requestedBpm': 90})
                self.assertEqual(len(saved['audio']), len(x))
                for t in ticks: self.assertLess(abs(int(np.argmax(np.abs(saved['audio'][t*sr-2000:t*sr+2000, 0]) > .4)) - 2000), 45, label)
                self.assertLess(saved['size'], os.path.getsize(wav)/4)

    def test_unpublished_titles_stay_out_of_the_public_log(self):
        self.assertIn('Secret', builder.label({'id': ID, 'title': 'Secret', 'status': 'published'}))
        for status in ('draft', 'scheduled', None): self.assertNotIn('Secret', builder.label({'id': ID, 'title': 'Secret', 'status': status}))

    def test_tempo_correction(self):
        """A kick at 120 BPM whose map says 60: corrected, refused, reset, and dropped with new audio."""
        sr = 44100; t = np.arange(int(sr*.2))/sr
        kick = .7*np.sin(2*np.pi*(50*t + 70*(1 - np.exp(-t*30))/30))*np.exp(-t*14); truth = np.arange(.5, 29, .5)
        x = np.zeros((30*sr, 2), 'float32')
        for b in truth: i = int(b*sr); x[i:i + len(kick)] += kick[:, None].astype('float32')
        with tempfile.TemporaryDirectory() as tmp:
            wav = os.path.join(tmp, 'a.wav'); sf.write(wav, x, sr)
            with open(wav, 'rb') as f: etag = hashlib.md5(f.read()).hexdigest()
            old = {'version': verify.MAP_VERSION, 'audioEtag': etag, 'medianBpm': 60.0, 'beats': [float(b) for b in truth[::2]], 'playback': 'copy'}
            def run(current, reason='tempo corrected', found=truth[::2]):
                saved = {}
                class Db:
                    def download_audio(self, path, target): shutil.copy(wav, target)
                    def upload_playback(self, *a): pass
                    def current_map(self, cid): return current
                    def upload_map(self, cid, record): saved.update(record)
                builder.build_one(Db(), lambda: lambda path: (list(found), []), {'id': ID, 'title': 't', 'reason': reason, 'current': current,
                                  'audio': {'path': 'drops/x/audio.wav', 'size': os.path.getsize(wav), 'etag': etag}}, False)
                self.assertIsNone(builder.needs_build({}, {'etag': etag}, saved), 'answered once, not on every run')
                return saved
            fixed = run({**old, 'requestedBpm': 120})
            self.assertAlmostEqual(fixed['medianBpm'], 120, delta=.5); self.assertFalse(fixed['requestFailed'])
            for b in fixed['beats']: self.assertLess(min(abs(truth - b)), .02)
            refused = run({**old, 'requestedBpm': 97})
            self.assertTrue(refused['requestFailed']); self.assertEqual(refused['beats'], old['beats'])
            reset = run({**old, 'requestedBpm': None, 'answeredBpm': 97}, found=truth)
            self.assertNotIn('requestedBpm', reset); self.assertAlmostEqual(reset['medianBpm'], 120, delta=.5)
            replaced = run({**old, 'audioEtag': 'before', 'requestedBpm': 97, 'answeredBpm': 97}, 'audio replaced')
            self.assertNotIn('requestedBpm', replaced)

    def test_compact_map_shape_matches_player_contract(self):
        beats = [0.5 + 0.5*i for i in range(10)]
        m = verify.compact_map(ID, 'sha', 'abc', 6.0, 'steady', beats)
        self.assertEqual(m['contentId'], ID); self.assertEqual(m['medianBpm'], 120.0)
        self.assertEqual(m['beats'], beats); self.assertEqual(m['audioEtag'], 'abc')
        json.dumps(m, allow_nan=False)

if __name__ == '__main__': unittest.main()
