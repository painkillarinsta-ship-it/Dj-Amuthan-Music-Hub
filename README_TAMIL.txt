DJ AMUTHAN – ULTIMATE AI MUSIC STUDIO
====================================

Windows நிறுவல்:
1. இந்த DJ_AMUTHAN folder-ஐ உங்கள் கணினியில் வைத்திருக்கவும்.
2. Python 3.10 அல்லது புதிய பதிப்பை python.org-ல் நிறுவவும். Installer-ல்
   "Add python.exe to PATH" என்பதைத் தேர்வு செய்யவும்.
3. setup.bat-ஐ இருமுறை கிளிக் செய்யவும். இது .venv என்ற local environment
   உருவாக்கி requirements.txt-ல் உள்ள packages-ஐ நிறுவும்.
4. விருப்பமாக Demucs AI separation நிறுவ வேண்டுமா என்று கேட்கும்.
   Y தேர்வு செய்தால் PyTorch உட்பட பெரிய download நடைபெறும். முதன்முறை
   AI separation செய்யும் போது htdemucs model-ஐ download செய்ய இணையம் தேவை.
5. start.bat-ஐ இயக்கவும். Browser-ல் http://127.0.0.1:8765 திறக்கும்.
   Backend சாளரத்தை மூடினால் local restoration / analysis / generation நிற்கும்.

OFFLINE STUDIO / ONLINE AI:
- Offline playback, browser audio controls மற்றும் கட்டளைகள் இணையமின்றி இயங்கும்.
- Python backend-ஐ இயக்கினால் local restoration filters, procedural music
  generator, mastering WAV மற்றும் analysis கிடைக்கும். இணைய சேவை தேவையில்லை.
- Online mode விருப்பமான OpenAI-compatible HTTPS chat endpoint-ஐ ஆதரிக்கும்.
  பயன்படுத்த ai_config.json-ல் online_provider.configured=true, base_url-ல்
  host மட்டும் (உதா. https://api.example.com), model பெயர் அமைத்து, Windows
  Environment Variable AMUTHAN_AI_API_KEY-ல் key அமைக்கவும். start.bat-ஐ
  மீண்டும் இயக்கி Online mode தேர்ந்தெடுத்த பின் அனுப்பும் text prompt provider-க்கு
  செல்கிறது; audio files அனுப்பப்படாது. Default-ஆக online AI முடக்கப்பட்டுள்ளது.
- Offline free-form chat விருப்பமாக Ollama தேவை. Ollama-ஐ தனியாக நிறுவி,
  உள்ளூர் model-ஐப் பதிவிறக்கி, ai_config.json-ல் "model" பெயரை அமைக்கவும்.
  உதாரணம்: "qwen2.5:3b". Ollama service-ஐ இயக்கிய பின் app-ஐ refresh செய்யவும்.
- Tamil / English text commands மற்றும் supported browser voice input செயல்படும்.
  Basic command actions-க்கு LLM தேவையில்லை.

Music Library:
- ADD TRACKS மூலம் பல audio files சேர்க்கவும்; ADD FOLDER மூலம் folder-ஐத் தேர்வு செய்யவும்.
- கோப்புகளை library panel-க்கு drag and drop செய்யலாம்.
- தேடல், playlist/folder filters, புதிய virtual playlist/folder, shuffle,
  repeat-one/repeat-list மற்றும் next/previous உள்ளன.
- Files மற்றும் playlist metadata இந்த browser-ன் IndexedDB/local storage-ல் மட்டுமே.
  Browser data clear செய்தால் library records நீங்கும்; அசல் கணினி files நீங்காது.
- Folder access browser-ல் user-ஆல் தேர்வு செய்யப்பட வேண்டும். Website-க்கு
  கணினி folders-ஐ அனுமதியின்றி scan செய்ய முடியாது.

Audio tools:
- Live Web Audio: Deep / Ultra / Super / Soft Bass, Bass Boost, Punch,
  10/20-band EQ, custom EQ, Vocal Clarity, Treble/Mid, Echo/Delay/Reverb,
  3D spatial send, stereo width, Flanger, Phaser, Chorus, Distortion,
  Noise Gate, compressor, limiter, normalizer, pitch.
- Time Stretch: Pitch slider playback rate-ஐ மாற்றுகிறது; pitch-ஐ காப்பாற்றும்
  professional time-stretch algorithm இந்த version-ல் இல்லை.
- Record Export என்பது browser ஆதரிக்கும் WebM/Opus அல்லது Ogg format.
- Python service உள்ளபோது AUTO MASTER WAV, Song Restoration WAV, track analysis,
  procedural beat/bassline generation கிடைக்கும். இவை DSP/synthesis tools;
  trained AI mastering/restoration/music-generation என்று தவறாகக் கூறப்படவில்லை.
- AMUTHAN AI Sound Cleaner-ல் ONE-CLICK SOUND CLEAN & BOOST மற்றும் AUTO AUDIO
  REPAIR தேர்ந்தெடுத்த track-ஐ local backend-க்கு மட்டும் WAV ஆக அனுப்பி process
  செய்கின்றன. Noise reduction, hum/click filtering, rumble cut, peak report உடன்
  புதிய WAV உருவாகும்; original file மாற்றப்படாது. BEFORE / AFTER PREVIEW மூலம்
  main player-ல் உள்ள அசல் பாடலையும் cleaned render-ஐயும் மாறிமாறிக் கேட்கலாம்.
- Cleaner/Repair முடிவில் உண்மையான input/output peak, applied DSP corrections,
  click/clipping detection report காட்டப்படும். இது heuristic DSP மட்டுமே; இழந்த
  தகவலை மீட்டெடுக்கவோ கடுமையான clipping/distortion-ஐ சரிசெய்யவோ உத்தரவாதமில்லை.
  பிரத்தியேக AI model பயன்படுத்தப்படவில்லை.
- SMOOTH BASS BOOST தேர்ந்த track-இன் low-band energy-ஐ browser-ல் அளந்து
  capped bass shelf அமைக்கிறது; 30 Hz rumble filter, final -1 dBFS safety ceiling
  உள்ளன. Bass preset-களில் Clean Bass, DJ Bass Boost கூடும்.
- HIGH VOLUME MASTER-ல் Master Volume, High Volume, Loudness, AGC, Dynamic Range,
  Bass/Treble மற்றும் Vocal Presence controls உள்ளன. Vocal Presence என்பது
  mid-frequency boost மட்டுமே; vocals-ஐ தனியாக பிரிக்காது. Output meter உண்மையான
  Web Audio output level-ஐ காட்டும். Final safety ceiling digital full-scale peak-ஐ
  கட்டுப்படுத்தும்; speaker distortion அல்லது பாதுகாப்பற்ற listening loudness-ஐ
  தடுக்க முடியாது.
- Sound Preset பட்டியலில் Studio Clean, Crystal Clear, Deep Bass DJ, Smooth Bass
  Boost, High Volume DJ, Vocal Clear, Old Song Restoration, Headphone Mode,
  Speaker Mode மற்றும் Balanced Master உள்ளன. தற்போதைய அமைப்புகளை SAVE CUSTOM
  செய்து browser-ல் local-ஆக வைத்துக்கொள்ளலாம்; RESET AUDIO SETTINGS மூலம்
  இயல்புநிலைக்கு மாற்றலாம்.
- Music Recreator புதிய, procedural synthesized backing உருவாக்குகிறது. இது
  upload செய்த பாடலைக் காப்பி செய்யாது, எந்த singer voice-யையும் clone செய்யாது.
- Vocal/Drum/Music buttons browser DSP estimates. இவை உண்மையான AI separation அல்ல.
  உண்மையான local AI stems-க்கு optional Demucs installation தேர்ந்தெடுத்து,
  AI STEMS button பயன்படுத்தவும். Model download முடிந்த பின் Vocals, Drums,
  Bass, Other மற்றும் Instrumental tracks தனித்தனியாக preview/download செய்யலாம்.
- MP3/FLAC browser playback ஆதரவு browser codec-ஐப் பொறுத்தது. Python processing
  க்காக app-இல் decode செய்த audio-வை WAV வடிவில் local service-க்கு அனுப்புகிறது.

Local service மட்டும் பயன்படுத்துதல்:
- start.bat service-ஐ 127.0.0.1-க்கு மட்டுமே bind செய்கிறது; LAN/internet-ல்
  மற்ற கணினிகளுக்கு server திறக்கப்படாது.
- requirements.txt: FastAPI, Uvicorn, NumPy, SciPy, SoundFile மற்றும் upload support.
- ai_config.json: optional Demucs/Ollama configuration.
- setup.bat-ஐ மீண்டும் இயக்கி விருப்ப Demucs packages நிறுவலாம்.

குறிப்புகள்:
- பெரிய track decode / Demucs processing-க்கு அதிக RAM மற்றும் CPU நேரம் தேவைப்படலாம்.
- Demucs AI processing முதன்முறை model weights-ஐ download செய்யக்கூடும்.
- Local audio files 100 MB, 20 நிமிட safety limit-க்குள் இருக்க வேண்டும் (backend).
- இந்த build-ல் Python interpreter இல்லாத கணினியில் backend-ஐச் சோதிக்க முடியவில்லை;
  Python நிறுவிய பின் setup.bat மற்றும் start.bat மூலம் இயக்கவும்.
