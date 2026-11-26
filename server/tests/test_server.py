import json
import threading
import time
import urllib.error
import urllib.request

import numpy as np
import pytest

from vorlesen import server as server_module
from vorlesen.engine import Engine
from vorlesen.server import make_server


class FakePlayer:
    def __init__(self, played):
        self.played = played

    def write(self, block):
        time.sleep(0.005)
        self.played.append(len(block))

    def close(self):
        pass


def fake_engine(played, seconds=0.2, error=None):
    def load():
        if error:
            raise RuntimeError(error)

        def synth(text):
            yield np.zeros(int(1000 * seconds), dtype=np.float32)

        return synth, 1000

    return Engine(load, lambda rate: FakePlayer(played))


def wait_idle(engine, timeout=3):
    end = time.time() + timeout
    while engine.status()["state"] != "idle":
        assert time.time() < end, "engine stays busy"
        time.sleep(0.01)


def test_speaks_every_chunk_then_idles():
    played = []
    engine = fake_engine(played)
    engine.speak("Hallo.")
    wait_idle(engine)
    assert sum(played) == 200 + 500  # speech plus half a second of silence


def test_ending_fades_out_into_silence():
    blocks = []

    class Recorder:
        def write(self, block):
            blocks.append(np.array(block))

        def close(self):
            pass

    def load():
        def synth(text):
            yield np.ones(150, dtype=np.float32)
            yield np.ones(30, dtype=np.float32)

        return synth, 1000

    engine = Engine(load, lambda rate: Recorder())
    engine.speak("Hallo.")
    wait_idle(engine)
    audio = np.concatenate(blocks)
    assert len(audio) == 180 + 500
    assert np.all(audio[:100] == 1)  # only the last 80 ms are faded
    assert np.all(np.diff(audio[100:180]) < 0)
    assert audio[179] == 0
    assert np.all(audio[180:] == 0)


def test_faster_speed_plays_less_audio():
    played = []
    engine = fake_engine(played, seconds=20)
    engine.speak("Hallo.", speed=1.5)
    wait_idle(engine, timeout=5)
    assert 20_000 / 1.5 <= sum(played) - 500 <= 20_000 / 1.5 + 4096  # at most the flush padding on top


def numbered_engine(played, seconds):
    """Every sample carries the number of the paragraph it belongs to."""

    def load():
        def synth(text):
            for _ in range(int(seconds * 10)):
                yield np.full(100, int(text.split()[1].strip(".")), dtype=np.float32)

        return synth, 1000

    return Engine(load, lambda rate: Recorder(played))


class Recorder:
    def __init__(self, played):
        self.played = played

    def write(self, block):
        time.sleep(0.005)
        self.played.extend(np.array(block))

    def close(self):
        pass


def wait_for(condition):
    end = time.time() + 3
    while not condition():
        assert time.time() < end
        time.sleep(0.005)


THREE = "Absatz 1.\n\nAbsatz 2.\n\nAbsatz 3."


def test_skip_jumps_to_the_next_paragraph():
    played = []
    engine = numbered_engine(played, seconds=20)
    engine.speak(THREE)
    wait_for(lambda: 1 in played)
    engine.skip()
    wait_for(lambda: 2 in played)
    engine.skip()
    wait_idle(engine, timeout=60)
    assert 0 < played.count(1) < 5000  # cut short
    assert 0 < played.count(2) < 5000
    assert played.count(3) > 19_000  # the rest is read completely
    assert engine.status()["error"] is None


def test_skip_on_the_last_paragraph_ends_reading():
    played = []
    engine = numbered_engine(played, seconds=100)
    engine.speak("Absatz 1.")
    wait_for(lambda: 1 in played)
    engine.skip()
    wait_idle(engine)
    assert played.count(1) < 5000


def test_skip_without_anything_playing_is_harmless():
    played = []
    engine = numbered_engine(played, seconds=1)
    engine.skip()
    engine.speak("Absatz 1.")
    wait_idle(engine)
    assert played.count(1) > 900


def paused_engine():
    played = []
    engine = numbered_engine(played, seconds=2)
    engine.speak("Absatz 1.\n\nAbsatz 2.")
    wait_for(lambda: 1 in played)
    engine.pause()
    time.sleep(0.1)
    return engine, played


def test_pause_halts_and_resume_continues_where_it_was():
    engine, played = paused_engine()
    count = len(played)
    time.sleep(0.2)
    assert len(played) == count
    assert engine.status()["state"] == "paused"
    engine.resume()
    assert engine.status()["state"] == "speaking"
    wait_idle(engine, timeout=10)
    # nothing is lost: only the 80 faded-in samples are no longer exactly the paragraph number
    assert 2000 - 80 <= played.count(1) <= 2000 + 1
    assert played.count(2) >= 2000 - 80


def test_stop_while_paused():
    engine, played = paused_engine()
    engine.stop()
    assert engine.status()["state"] == "idle"
    count = len(played)
    time.sleep(0.2)
    assert len(played) == count
    engine.speak("Absatz 3.")
    wait_for(lambda: 3 in played)


def test_skip_while_paused_continues_with_the_next_paragraph():
    engine, played = paused_engine()
    engine.skip()
    wait_for(lambda: 2 in played)
    wait_idle(engine, timeout=10)
    assert played.count(1) < 1000


def test_pause_and_resume_without_playback_are_harmless():
    engine = numbered_engine([], seconds=1)
    engine.pause()
    engine.resume()
    assert engine.status()["state"] == "idle"


@pytest.mark.parametrize("state, quits", [("idle", True), ("paused", True), ("speaking", False), ("loading", False)])
def test_server_quits_when_nothing_happens(state, quits, monkeypatch):
    class Stub:
        last_active = 0

        def status(self):
            return {"state": state}

    stopped = []
    ticks = iter(range(2))
    monkeypatch.setattr(server_module.time, "sleep", lambda _: next(ticks))
    stub_server = type("S", (), {"shutdown": lambda self: stopped.append(True)})()
    try:
        server_module.exit_when_idle(stub_server, Stub(), 0)
    except StopIteration:
        pass
    assert bool(stopped) is quits


def test_stop_cuts_playback():
    played = []
    engine = fake_engine(played, seconds=100)
    engine.speak("Hallo.")
    time.sleep(0.1)
    engine.stop()
    assert engine.status()["state"] == "idle"
    time.sleep(0.1)
    count = len(played)
    time.sleep(0.1)
    assert len(played) == count
    assert sum(played) < 100_000


def test_load_error_is_reported_and_next_try_possible():
    engine = fake_engine([], error="kaputt")
    engine.speak("Hallo.")
    wait_idle(engine)
    assert "kaputt" in engine.status()["error"]


@pytest.fixture
def url():
    server = make_server(fake_engine([]), port=0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()


def call(url, data=None, headers=None):
    request = urllib.request.Request(url, data=data, headers=headers or {})
    with urllib.request.urlopen(request, timeout=3) as response:
        return json.load(response)


def test_http_speak_and_status(url):
    ok = {"X-Vorlesen": "1"}
    assert call(url + "/speak", json.dumps({"text": "Hallo."}).encode(), ok)["ok"]
    assert call(url + "/status", headers=ok)["state"] in {"loading", "speaking", "idle"}


def test_http_controls(url):
    for route in ("/skip", "/pause", "/resume", "/stop"):
        assert call(url + route, b"", {"X-Vorlesen": "1"}) == {"ok": True}


@pytest.mark.parametrize("headers", [{}, {"X-Vorlesen": "1", "Host": "evil.example"}])
def test_http_rejects_websites(url, headers):
    with pytest.raises(urllib.error.HTTPError) as caught:
        call(url + "/speak", b'{"text":"x"}', headers)
    assert caught.value.code == 403


@pytest.mark.parametrize(
    "body",
    [b"nope", b'{"text":"x","speed":"schnell"}', b'{"text":"x","speed":9}', b'{"text":"x","speed":NaN}'],
)
def test_http_rejects_bad_body(url, body):
    with pytest.raises(urllib.error.HTTPError) as caught:
        call(url + "/speak", body, {"X-Vorlesen": "1"})
    assert caught.value.code == 400
