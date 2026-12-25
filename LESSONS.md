# Lessons

Faults that surprised us, newest first. Read the ones that touch what you are changing.

## Chrome holds MP4 recordings back (0.1.0)

`MediaRecorder` with `video/mp4` releases data only at key frames, by default up to five seconds late, so a crashed tab lost most of a short recording. Matroska with H.264 arrives every two seconds. It is now the first choice, and the server repackages it as MP4 without compressing it again. Found by the test that kills a tab while offline.

## Two WebRTC offers at once can leave a call dead (0.1.0)

With the usual "perfect negotiation", both sides offered as soon as they met. When the offers crossed, Chrome rolled one back and then sometimes never gathered network candidates. About one join in five hung with no error. Now only one side opens. `mendLinks` restarts any link that is still not connected after eight seconds, as a safety net.

## Controls that move get misclicked (0.1.0)

Stopping a recording removed a form from the control bar, which slid Start under the pointer as someone went to press Leave, and began a new take. Start and Stop now stay in one place, nothing else moves, and Start ignores clicks for a moment after a stop.
