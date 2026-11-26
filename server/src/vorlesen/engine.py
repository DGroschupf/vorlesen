"""Generate speech and play it while it is still being generated."""

import queue
import threading
import time

import numpy as np

from vorlesen.clean import chunks, clean
from vorlesen.tempo import Tempo

DONE = None
FADE_SECONDS = 0.08
SILENCE_SECONDS = 0.5


class Job:
    def __init__(self, text: str, speed: float):
        self.text = text
        self.speed = speed
        self.cancelled = threading.Event()
        self.audio: queue.Queue = queue.Queue()


class Engine:
    """`load()` returns (synth, sample_rate); `open_player(rate)` returns an object with write() and close().

    MLX binds its streams to a thread, so loading and generating both happen on one worker thread.
    """

    def __init__(self, load, open_player):
        self._load = load
        self._open_player = open_player
        self._jobs: queue.Queue = queue.Queue()
        self._lock = threading.Lock()
        self._current: Job | None = None
        self._state = "idle"
        self._error: str | None = None
        self.last_active = time.monotonic()
        threading.Thread(target=self._work, daemon=True).start()

    def speak(self, markdown: str, speed: float = 1.0) -> bool:
        """Stop whatever is playing and read `markdown`. False if nothing is left to read."""
        text = clean(markdown)
        self.stop()
        if not text:
            return False
        job = Job(text, speed)
        with self._lock:
            self._current, self._state, self._error = job, "loading", None
            self.last_active = time.monotonic()
        self._jobs.put(job)
        return True

    def stop(self) -> None:
        with self._lock:
            if self._current:
                self._current.cancelled.set()
                self._current.audio.put(DONE)
            self._current, self._state = None, "idle"
            self.last_active = time.monotonic()

    def status(self) -> dict:
        with self._lock:
            return {"state": self._state, "error": self._error}

    def _finish(self, job: Job, error: Exception | None = None) -> None:
        with self._lock:
            if self._current is job:
                self._current, self._state = None, "idle"
                self._error = str(error) if error else None
                self.last_active = time.monotonic()

    def _work(self) -> None:
        model = None
        while True:
            job = self._jobs.get()
            if job.cancelled.is_set():
                continue
            try:
                model = model or self._load()
                synth, rate = model
                threading.Thread(target=self._play, args=(job, rate), daemon=True).start()
                try:
                    for piece in chunks(job.text):
                        for audio in synth(piece):
                            if job.cancelled.is_set():
                                break
                            job.audio.put(audio)
                        if job.cancelled.is_set():
                            break
                except Exception as error:
                    self._finish(job, error)
                    job.cancelled.set()
                    raise
                finally:
                    job.audio.put(DONE)
            except Exception as error:  # report to the extension instead of killing the worker
                print(f"error: {error!r}", flush=True)
                self._finish(job, error)
                job.cancelled.set()

    def _play(self, job: Job, rate: int) -> None:
        player = None
        try:
            block = max(1, rate // 10)  # 100 ms, so "stop" reacts quickly
            fade = int(rate * FADE_SECONDS)
            held = np.zeros(0, dtype=np.float32)  # the newest audio, in case it turns out to be the end

            tempo = Tempo(job.speed)

            def write(samples):
                for start in range(0, len(samples), block):
                    if job.cancelled.is_set():
                        return
                    player.write(samples[start : start + block])

            while (audio := job.audio.get()) is not DONE:
                if player is None:
                    player = self._open_player(rate)
                    with self._lock:
                        if self._current is job:
                            self._state = "speaking"
                held = np.concatenate([held, tempo.feed(audio)])
                cut = max(0, len(held) - fade)
                write(held[:cut])
                held = held[cut:]
            if player and not job.cancelled.is_set():
                held = np.concatenate([held, tempo.flush()])
                write(held[: max(0, len(held) - fade)])
                held = held[max(0, len(held) - fade) :]
                # Closing the speaker right after the last word sounds like a click: fade out, then pad with silence.
                write(held * np.linspace(1, 0, len(held), dtype=np.float32))
                write(np.zeros(int(rate * SILENCE_SECONDS), dtype=np.float32))
        except Exception as error:
            print(f"playback error: {error!r}", flush=True)
            job.cancelled.set()
            self._finish(job, error)
        finally:
            if player:
                player.close()
            if not job.cancelled.is_set():
                self._finish(job)
