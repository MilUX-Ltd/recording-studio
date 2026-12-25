# Transcripts

A transcript shows who said what and when. You need one to edit by text or with an AI assistant. The studio works without.

When a recording is ready, the studio transcribes each voice on its own, so it always knows who is speaking. It writes `transcript.md` to read, and `words.json` with the time of every word.

## Choose how

| | Where voices go | Good for |
|---|---|---|
| **No transcript** | Nowhere | You edit by ear, or transcribe later |
| **On the same computer** | Nowhere | The Mac app. It takes a while on an older machine |
| **Your own speech server** | A machine you control | A computer with a strong graphics card |
| **A transcription service** | That company | No suitable machine. Check that your guests agree |

The language is English unless you change it. `auto` detects it with whisper.cpp. Other servers may not accept `auto`.

## On the same computer

**Mac app.** Select **Set up** beside Transcripts, choose **Make them on this Mac** and select **Save**. The speech model downloads by itself.

**From the code.** Install whisper.cpp (`brew install whisper-cpp`) and download a model from <https://huggingface.co/ggerganov/whisper.cpp>. `ggml-large-v3-turbo.bin` is a good choice. Then in `.env`:

```sh
SPEECH_MODEL=/path/to/ggml-large-v3-turbo.bin
```

This does not work with Docker, because a model inside a container cannot use the graphics card on most machines. Run a speech server beside it instead.

## Your own speech server, or a service

Anything that accepts OpenAI's transcription format works, if it can give the time of each word. That includes whisper.cpp's own server, Speaches, and OpenAI.

To run whisper.cpp's server on a machine on your network:

```sh
whisper-server --model ggml-large-v3-turbo.bin --host 192.0.2.10 --port 8080 --inference-path /v1/audio/transcriptions
```

It has no password, so keep it on your own network.

In the Mac app, select **Set up** beside Transcripts and choose **Send them to another computer**. On a server, in `.env`:

```sh
SPEECH_SERVER=http://192.0.2.10:8080
# If it asks for them:
SPEECH_MODEL=large-v3-turbo
SPEECH_KEY=
SPEECH_LANGUAGE=en
```

With Docker, `localhost` means the studio's own container. Use the machine's network address.

## If a transcript fails

The session page says why and offers **Try the transcript again**. The recording itself is safe.

Expect mistakes in names and technical words. Correct `transcript.md` if you will publish it. Edits use the times in `words.json`, so correcting the text does not affect them.
