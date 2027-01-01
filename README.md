# TalkBox for phones

Free, offline type-to-speech for iPhone and Android. Open https://matthew547333.github.io/talkbox/ on the phone, download a voice once, and add it to the home screen. After that it works with no internet. Speech is made on the phone by [Piper](https://github.com/rhasspy/piper) (MIT) running in the browser with onnxruntime-web (MIT) and piper-phonemize/espeak-ng (GPL-3.0).

Add your own Piper voice from the settings sheet: pick its `.onnx` and `.onnx.json` files.

Voices: Ryan (CC BY-NC-SA 4.0 data), John (public-domain LibriVox data), Lessac (Blizzard 2013, non-commercial). Personal, non-commercial use.

# TalkBox for Windows

Download [TalkBox.zip](https://matthew547333.github.io/talkbox/desktop/TalkBox.zip). Right-click it, choose Properties, tick Unblock if it is shown, then choose Extract All and put the folder somewhere permanent. Open the folder and double-click `Make desktop shortcut.bat` once.

The Ryan voice is included. To add [John](https://matthew547333.github.io/talkbox/desktop/TalkBox-voice-John.zip) or [Lessac](https://matthew547333.github.io/talkbox/desktop/TalkBox-voice-Lessac.zip), copy the two files from that zip into TalkBox's `voices` folder and restart it.
