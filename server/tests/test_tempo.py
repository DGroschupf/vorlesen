import numpy as np
import pytest

from vorlesen.tempo import Tempo

RATE = 24000


def sine(seconds=3.0, hz=220):
    return np.sin(2 * np.pi * hz * np.arange(int(RATE * seconds)) / RATE).astype(np.float32)


def stretch(audio, speed, piece=2400):
    tempo = Tempo(speed)
    out = [tempo.feed(audio[i : i + piece]) for i in range(0, len(audio), piece)]
    return np.concatenate([*out, tempo.flush()])


def test_normal_speed_leaves_audio_untouched():
    audio = sine()
    assert np.array_equal(stretch(audio, 1.0), audio)


@pytest.mark.parametrize("speed", [0.8, 1.3, 1.5])
def test_changes_length_but_not_pitch(speed):
    out = stretch(sine(), speed)
    assert out.dtype == np.float32
    assert 3.0 / speed <= len(out) / RATE <= 3.0 / speed + 0.25  # never lose the last word
    middle = out[RATE // 2 : RATE // 2 + RATE]  # one second, so FFT bins are 1 Hz apart
    assert np.argmax(np.abs(np.fft.rfft(middle))) == pytest.approx(220, abs=3)
