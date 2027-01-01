# OpenChurch Broadcast Studio

OpenChurch Broadcast Studio is an open desktop production suite for churches and large venues. It combines live presentation, multi-display projection, lower thirds, recording, multi-destination streaming, operator controls, audio mixing, Multiview, and lightweight post-production in one interface.

Scripture text must always be displayed without source markup or stray angle delimiters (`<`, `>`, `‹`, `›`), including encoded versions. Preserve the scripture's words and normal punctuation. This is a permanent requirement across future updates, protected by the shared scripture sanitization regression tests.

Press **Escape** while the studio or any display window is focused to close all Program, lower-third, and Multiview display windows and return to the studio controls, including when presenting on the primary screen.

## Download

Download the current Windows, macOS, or Linux installer from the [latest GitHub release](https://github.com/WealthGate/DualCast-Studio/releases/latest).

The current release is **v0.6.89**.

- Windows: download the `.exe` installer or portable `.zip`.
- macOS: download the `.dmg` or `.zip`.
- Linux: download the `.AppImage` or `.deb`.

The current builds are not code-signed. Windows SmartScreen or macOS Gatekeeper may therefore ask users to confirm that they trust the download.

## OpenChurch Broadcast Studio 0.6.89

- The studio opens at the top left of the usable desktop at full height and 99.7% width. Projectors and Multiview retain their own positions.
- Compact windows keep manual update checks in Menu. Checking again preserves an active download or a ready installer.
- Startup loads saved shortcuts directly. A busy key leaves the other shortcuts available. Restarted ASIO inputs ignore late packets from the previous session, and direct audio feeds disconnect if the renderer exits.

## OpenChurch Broadcast Studio 0.6.88

- Automatic recovery now protects Program when projecting and streaming together. It responds to overloaded video encoders as well as missed render deadlines. Simultaneous recording or network picture output keeps independent timing.
- After two empty capture starts, automatic recovery switches to a separate canvas track at up to 30 fps for that broadcast. Ordinary network reconnects preserve your selected settings.
- Live sources can redraw from their playback clock when decoded-frame counts stop changing. A disappearing video surface no longer leaves the next layer in the wrong position.

## OpenChurch Broadcast Studio 0.6.87

- The main window opens centered at 98% of the desktop’s available width and height. You can still resize it. Projectors and Multiview keep their own settings.
- When a live stream loses its connection, OpenChurch shows reconnection progress and waits up to five seconds between recorder retries. Actual recovery can take longer.
- With automatic recovery enabled during standalone streaming, Preview slows first under load. Sustained pressure can temporarily lower Program frame rate. The rate steps back up when performance recovers. Memory pressure also reduces Preview resolution.
- Direct Velora feeds share the Program audio clock to reduce buffering and drift. Rehearse with your cameras and microphones before a service.

## OpenChurch Broadcast Studio 0.6.85

- Once live, automatic recovery keeps retrying temporary interruptions with up to 15 seconds between attempts. Stop cancels retries. A failed destination can stay offline while the remaining outputs continue. Check the destination list before restarting the whole broadcast.
- Preview runs at up to 15 fps during streaming to give Program more processing time. The selected stream frame rate stays unchanged. Recovery also checks for missing video when audio keeps flowing.
- In Audio Mixer, lower effect strength in 5% steps. Try 25% for lighter Studio Warmth or 0% to bypass processing. Muted inputs release built-in voice effects. Glue and Master at 0% also bypass their processing, including Master's peak protection.

## OpenChurch Broadcast Studio 0.6.84

- Short upload stalls have a bounded recovery window. Reconnecting keeps the selected video bitrate, resolution and frame rate. Sustained congestion or hardware overload can still interrupt delivery.
- Sanctuary displays can recover after a missing frame acknowledgement. A buffering video can hold its last picture while the other layers continue. Look in **Sources** to retry or dismiss a disconnected input.
- Type **John 3 16** or **1 Corinthians 13 4-7** at the top of Scripture, or choose a book, chapter and verse in the grids. Shift-click the last verse to extend a range. Press Enter in the reference field or double-click a verse to go live.
- Live Preview Blend stays where you release it. Moving fully right completes the transition. The virtual camera uses one Start/Stop control.
- Connected accounts use the channel or profile name provided by YouTube or Facebook.

Starting with v0.4.0, the installed app checks GitHub Releases automatically. The v0.6.9 header keeps an update button visible at all times, shows the installed version, changes to `Update to v[version]` when a newer release is detected, reports download progress, and then changes to `Restart & Install`. `Menu > Check for Updates` remains available as an additional manual check, and the alert includes a GitHub download fallback.

### What's new in v0.6.77

- Drag a channel by its top grip onto another channel to change the order. Use the bottom edge to lengthen or shorten it. Double-click that edge to fill the available height. Vertical faders and meters grow together. With a handle focused, use arrow keys to move or resize, or Home on the bottom handle to return to the compact height.
- The layout is saved on this computer. Choose **Mixer → Reset mixer arrangement** to return to the default order and sizes. PC playback appears as a movable strip while capture is on.
- Under **Mixer**, choose **Restore** to bring a hidden source back muted, or **Delete** to remove the entire source from the project. Confirm only if you want it removed from every affected scene, including any live picture. Original files remain on disk.

### What's new in v0.6.76

This release includes the v0.6.75 changes below. Under **Settings → General → Keep awake**, choose streaming and projection independently. Both options default to on. Streaming detects a recorder that silently stops delivering data and retries temporary capture failures within the existing five-attempt recovery limit. Manual Stop cancels retries. Power loss, computer restarts and prolonged network outages still interrupt a broadcast. Automatic stream recovery now requests a lower bitrate if a live encoder disconnects before its write timeout. Switching back from shared ASIO restores individual input assignments while the mixer remains open. Unassigned extra inputs return muted to prevent duplicate microphone audio. The slide editor now saves edited Scripture references consistently.

### What's new in v0.6.75

Mixer changes take effect immediately while rapid settings saves are grouped. New audio routes fade in briefly. ASIO capture now buffers incoming samples without recopying partial packets. Changing physical drivers or sample rates can still interrupt capture. Set these before going live.

Classic and Designer lower thirds prioritize Scripture references whenever presentation text is visible. Phone and PC controllers keep **Hide lower third** and **Hide all text** within reach on every tab. With projection running, **Blank screens** hides the projected picture without blacking out the stream. Choose a single screen when several are connected. Restore from the same bar or the desktop Program header.

During input changes, the previous microphone can remain audible for up to 2.5 seconds while the new device starts. Mute the channel first if privacy matters. Unresponsive ASIO capture is restarted independently of Program.

**PC playback for the house and stream**

1. Play media through the PC's default audio output. Silence notifications and turn off Program monitoring. Open **Audio Mixer → PC audio → Start PC audio**. System audio capture requires OS support and permission.
2. Choose **Send to Program** for the stream and recording. Adjust Program level. The master mute still applies. This channel takes the place of duplicate screen and window audio while enabled.
3. For an additional in-house feed, select a separate speaker, USB interface or HDMI output and adjust House level. The original PC output continues playing. Devices must be exposed as separate system outputs. The default output is excluded to prevent feedback.
4. Select **Stop PC audio** when finished. Capture starts off each session. Any independently enabled screen or window audio resumes its ordinary routing when the Program send is off.

### What's new in v0.6.74

On a phone or PC, open **Display → Backgrounds**, select a screen, choose a picture or video, then **Upload to studio** and **Apply background**. Uploads stay in the studio library. Use JPG, PNG, GIF, WebP, MP4, MOV or WebM files up to 256 MB. Playback depends on the studio's supported codecs.

In the desktop Audio Mixer, open a source's menu and choose **Remove audio from mixer** to mute and hide its channel while keeping the visual source. Open **Mixer → Restore** for that source to bring the channel back muted. Use ordinary Mute for temporary silence.

### What's new in v0.6.73

Phone and PC operators can edit or delete slides, type Scripture, import lyrics, save songs and create slides. The new Display tab controls backgrounds, lower-third styles, fonts, sanctuary text and connected screens. Update the studio and reload the controller. See the [remote guide](docs/mobile-control.md).

### What's new in v0.6.72

Phone, tablet and PC controllers now expand each slide card to fit the full text. Long lyrics, Scripture and announcements wrap inside their cards, and the selected slide comes into view as you advance. Studio menus, mixer labels and narrow panels adapt to smaller windows.

### Included from v0.6.71

On Windows, open **Audio Mixer → ASIO → Find ASIO devices** and choose one interface for all mixer lines. Each line selects its physical channel. Open the manufacturer's control panel here, choose a supported capture rate, or increase the shared audio safety buffer for a busy PC. The capture path now buffers continuously on the audio rendering thread.

On the remote controller, double-click or double-tap a visible lyric or Scripture slide to put it on Program. Previous and Next appear beneath the monitor across tabs. In the studio's Scripture panel, double-click a verse number to go live.

### Included from v0.6.70

Windows operators can route individual ASIO interface inputs to mixer lines. Install the manufacturer’s 64-bit ASIO driver, connect the interface and select **Audio Mixer → Find ASIO inputs**. Open **Primary microphone** settings, select the ASIO device and choose its physical input. Use **Add input line** for each additional vocalist or instrument, name the line, select its input and unmute it. For a stereo keyboard on two jacks, use one line per jack. Check the individual meters before going live.

The device menu shows the input and output counts reported by the driver. This release supports ASIO capture. Program playback and monitoring use the existing output settings.

### Included from v0.6.69

Select **Dismiss** at the right of a capture warning to close it when a source window has been closed.

### Included from v0.6.68

Control the studio from another PC with a desktop browser layout, a persistent Program monitor and guides for Scripture, lyrics, lower thirds and scrolling announcements. [Connection and operator guide](docs/mobile-control.md)

### Included from v0.6.67

Program Master volume, Live Preview Blend and the Program Equalizer use the same filled track and center-marked slider handle. [Release notes](docs/releases/v0.6.67.md)

### Included from v0.6.66

Open a channel name to set its device, routing or effects. The compact vertical layout keeps the meters, gain and mute controls in view. Vocal Plate adds stereo reverb, and Studio Warmth adds adjustable saturation. [Release notes](docs/releases/v0.6.66.md)

### Included from v0.6.65

The audio mixer fits more inputs with effect dropdowns, slim level meters and wrapping channel strips. Radio Gold and Lead Vocal soften close-mic sibilance. [Release notes](docs/releases/v0.6.65.md)

### Included from v0.6.64

Side-by-side mixer strips, adjustable effect strength, combined Glue and Master, and improved stream recovery and audio timing. [Release notes](docs/releases/v0.6.64.md)

### Included from v0.6.63

One-click instrument presets, Program dynamics, source and master VST inserts, a switchable mixer layout and direct Program projection. [Release notes](docs/releases/v0.6.63.md)

### Included from v0.6.60

File playback follows the media clock, and local monitoring can compensate for mirrored-display latency during file playback. [Release notes](docs/releases/v0.6.60.md)

### Included from v0.6.59

Mirrored sanctuary video skips redundant frame encoding and copying during live streaming. The schedule selector beside **Add to Schedule** follows the active theme. [Release notes](docs/releases/v0.6.59.md)

### Included from v0.6.58

The desktop panels, Multiview and mobile remote give more room to controls and service content by removing explanatory captions. [Release notes](docs/releases/v0.6.58.md)

### Included from v0.6.57

- On the mobile Scripture tab, select a book and chapter, then double-tap a verse to show it in Preview and Program.
- Open **Service** on the remote to find a saved schedule, song, hymn or prepared slide and cue it privately or take it live.
- Use **Panels → Lock dock layout** to preserve floating and docked panel positions and sizes.
- Automatic stream recovery detects sustained delivery slowdowns during long broadcasts.

See the [v0.6.57 release notes](docs/releases/v0.6.57.md).

### Included from v0.6.56

Select **Send to stream** in Streaming Destinations, then speak or play a source and check the Program level. **Open Audio Mixer** leads directly to device selection, mutes and faders. Mixer changes to an on-air source take effect immediately.

See the [v0.6.56 release notes](docs/releases/v0.6.56.md).

### Included from v0.6.53

- Drag a floating panel by its header to any dock edge. Drop on **Tab here** to join a group or use a split target to place it beside another dock.

See the [v0.6.53 release notes](docs/releases/v0.6.53.md).

### Included from v0.6.50

- Use **Find in Service** to open Scripture, prepared sermon slides, song lyrics and scenes. **Cue in Preview** keeps Program unchanged until you take the cue live.
- Reopen docks through **Panels** and choose from eight operator themes in **Settings → Appearance**.
- Jump to **VST effects** directly from the Audio Mixer. Review the Terms and Conditions during setup or on the first launch of a new version.

See the [v0.6.50 release notes](docs/releases/v0.6.50.md) and [Terms and Conditions](assets/terms-and-conditions.txt).

### Included from v0.6.49

- Keep the larger **Program Master** fader visible while scrolling the Audio Mixer.
- Mix up to eight mic and instrument lines with independent devices or channels, names, mutes, and levels.
- Apply **Radio Gold**, **Lead Vocal**, **Choir**, or **Clean** to each line. The effects run locally and lines on the same selected device share its capture.

See the [v0.6.49 release notes](docs/releases/v0.6.49.md).

### Included from v0.6.48

- Use **Replace Source Audio** to make ReaStream or another receiver the only audio source for Program, recording, and streaming.
- Scan and use Windows x64 VST3 effects alongside existing VST2 effects. Load the audio bridge in the installed app and preserve useful errors if a plugin stops during startup.
- Float, move, resize and redock workspace panels.
- Find service items by slide text, browse a scheduled deck privately, and take any slide live. Filter the Lower Third queue by deck or search across it.

See the [v0.6.48 release notes](docs/releases/v0.6.48.md).

### Included from v0.6.47

- Keep the outgoing scene on Program while the incoming scene prepares its picture.
- Use a 400 ms fade by default, keep **Cut** available, and start interrupted transitions from the picture already on screen.
- Keep the **LIVE** indicator on the outgoing scene until the handoff completes. Wait for browser sources to load before sending their first frame.

See the [v0.6.47 release notes](docs/releases/v0.6.47.md).

### Included from v0.6.46

- Keep plugin diagnostic output out of the native audio protocol, preventing false **invalid audio** failures.
- Accept VST2 effects that finish initializing during Open and effects using the older float32 processing callback.
- Preserve split UTF-8 plugin names, tolerate bounded diagnostic logs, and drain probe status before reporting process-exit failures.
- Explain initialization/license failures and unsupported MIDI instruments. ReaStream remains supported as an audio effect.
- Identify preset restoration crashes and explain recovery while retaining the previous preset on disk.

See [VST scanning and ReaStream setup](docs/vst-scanning-and-reastream.md) and [v0.6.46 notes](docs/releases/v0.6.46.md).

### Included from v0.6.45

- Add **Text Only (No Logo)** beside All outputs, retaining the logo configuration and showing text in Classic/Designer lower thirds on Program, Preview, and connected outputs.
- Add **Clear All Slides** with confirmation, retaining saved services and offline content and preventing delayed Scripture lookups from restoring cleared slides.
- Add **Add to Schedule** directly to text/lyrics, song, Scripture, Designer, scene, and source workflows, plus drag ordering with saved order and up/down controls.
- Make a schedule-item click display its first slide and open the correct controls; restore frozen/black/hidden output and route scheduled text to sanctuary displays.
- Refresh saved schedules after settings load, sanitize saved Scripture references, preserve independent layouts, and patch audited dependencies, including Electron 42.11.16.

See [operating instructions and verification](docs/presentation-workflow-0.6.45.md) and [release notes](docs/releases/v0.6.45.md).

### Included from v0.6.43

- Add OpenChurch Remote, an installable mobile web app for Android phones/tablets, iPhone, and iPad, with large touch controls and responsive layouts.
- Switch camera scenes, TAKE Preview, control text/lyrics/Scripture and scrolling announcements, start/stop recording, adjust master audio, and freeze or black out Program.
- Stage presentation text privately before showing it live; keep slide navigation within the current presentation and retain pending desktop layout edits when changing Program tickers.
- Connect on the same Wi-Fi, or configure a private HTTPS address through Tailscale Serve for access from mobile data or another network. Secure sessions replace PINs embedded in shared addresses, and disconnected controls never queue commands.

Open **Venue & Outputs → Mobile Control & LAN Output**. See the [mobile setup guide](docs/mobile-control.md) and [release notes](docs/releases/v0.6.43.md).

### Included from v0.6.42

- Keep connected screen choices visible in Mirror Program and Independent Layout, including startup, switching modes and connecting displays. Share one display inventory across panels. Open **Display screens** in Controls or **Tools → Display Screens & Mode…**.
- Make **Mirror Program · all screens** authoritative: saved backgrounds no longer silently force independent output. Preserve backgrounds for reuse, show **Individual screen layouts** when screens differ, and route video consistently through a shared resolver.
- Animate independent display text when showing live, changing slides and hiding text, following the selected entrance/exit and duration. Editing the same live cue keeps its animation position.
- Add six Designer Title + Content styles—**Beacon, Ember, Verdant, Cobalt, Porcelain and Royale**—for twelve total. New compositions include split title panels, accent rails and double frames. Use bolder defaults, independent font weights from Regular to Black and custom installed font names for title and content.
- Add **Delete** to every uploaded background, including unavailable files. Confirm the filename, delete the managed copy, preserve originals and other files, clear its current/saved-profile background references to their base colors, and recover from canceled or failed deletion.
- Consolidate repeated screen detection, output routing, frame subscription handling, resolution choices and development camera status without removing the separate output capabilities.

See [display routing, animations, designs and deletion](docs/display-workflow-0.6.42.md).

### Included from v0.6.40

- Set backgrounds in three steps: choose a numbered screen/output, choose an uploaded file, then apply. Screen cards show names, resolution, output role, open status and the current background. **Identify screens** briefly shows matching OpenChurch numbers on the physical displays.
- Browse **Your uploaded files** with image/video thumbnails, search and type filters. Successful uploads remain visible and reusable after reopening the studio, including when other files in the same upload fail. The first new file is selected for preview; applying remains explicit.
- Use **Apply & show** to save the background and open the chosen screen directly. The lower-third screen edits the band background; sanctuary choices keep their own assignments. Disconnected screens report an error instead of opening on the primary screen. Failed settings saves roll back their changes while preserving newer edits.

See [background assignment and uploaded files](docs/background-assignment-0.6.40.md).

### Included from v0.6.39

- Choose **Lower Third Studio → Designer · Title + Content** for six original styles: **Prism, Aurora, Editorial, Glassline, Momentum and Sanctuary**. Customize title and content colors, panels, fonts, sizes, alignment, letter spacing and emphasis separately; choose shapes, placement, gradient, border, shadow and logo framing. The existing **Classic lower third** remains available and stays selected on upgrade.
- Reuse the existing standard lower-third logo. Show a new card live, cue a private Preview copy, update a loaded card, or opt into **Update live while typing**. Live text edits retain the cue ID and do not replay entrances. Song titles and Scripture references supply the title automatically. Add layered reveal, soft spring and downward slide to entrance/exit choices.
- Restore **Verse** and **Through verse** selectors alongside **Jump to verse → Jump live**. Show a selected verse/range, or jump immediately to one verse with Enter. Previous/Next move beyond the selected range. Online lists use standard KJV chapter counts; offline lists follow the selected library, including missing verses.
- Save title/content styling and titles locally, preserve titles in service schedules, and redraw newly loaded logos on Program and transparent lower-third outputs.

See [designer lower thirds and verse selection](docs/designer-lower-thirds.md).

### Included from v0.6.38

- Add **Audio Mixer → Scan installed VST2 plugins** and **Scan folder…**. Scan common Windows x64 VST folders, registered custom locations and remembered folders, with isolated DLL validation, duplicate detection and scan details for incompatible files.
- Make plugin selection update from action results as well as status notifications. Enable opens native controls automatically, including ReaStream; missing files and a missing host now explain how to recover. Wait for scan helpers to release plugins before activation.
- Keep existing plugin registrations and saved presets. For ReaStream, select the 64-bit ReaPlugs DLL, enable it, then turn on **Enable audio/MIDI**, choose **Receive audio/MIDI** and match the sender's identifier. One Windows x64 VST2 effect can run at a time; VST3 and 32-bit plugins remain unsupported.

See [VST scanning and ReaStream setup](docs/vst-scanning-and-reastream.md).

### Included from v0.6.37

- Fix the **Object has been destroyed** main-process popup on closing the app. Audio plugin cleanup and the other output/status services now skip destroyed renderers safely, including the window/renderer destruction race. Plugin and camera ownership also refresh correctly when the studio is reopened.
- Add **Controls → Backgrounds**, one shared local image/video library with separate choices for Program, the shared sanctuary layout, each connected sanctuary display, and the lower-third band. Upload files once; choose an image, a muted looping video, or **None**, preview fit/color/opacity, then Apply. Files copy into app storage and assignments save locally.
- Keep monitor background overrides separate from other screens and Program recordings/streams. Custom sanctuary backgrounds use the independent text layout. Lower-third video keeps animating after text entrances and clears correctly when None is selected.

See [background setup and shutdown verification](docs/backgrounds-and-shutdown.md).

### Included from v0.6.35

- Add **Install / Start / Stop Virtual Camera** in Controls on Windows x64. Select **OpenChurch Virtual Camera** in a compatible meeting, browser or production app to receive live Program at 720p/30, including transitions, overlays, Freeze and Cut to Black.
- Include both 64-bit and 32-bit DirectShow camera components, per-user installation and removal, bounded frame transport, black output after stopping, and automatic cleanup when the studio closes. Audio is selected separately in the receiving app. Native macOS/Linux virtual cameras and Media Foundation-only clients are not supported in this release.

See [Virtual Camera setup and compatibility](docs/virtual-camera.md).

### Included from v0.6.34

- Preserve queued audio/video through short upload stalls instead of flushing both tracks and waiting for a new keyframe. Sustained congestion requests fresh, lower-bandwidth capture on its first detected occurrence. Healthy streams keep the selected settings. Recovery retains its reduced video profile for that broadcast, progressing to 720p/30 and then 720p/15 if needed; the selected audio bitrate is preserved.
- Preserve source dynamics by disabling microphone/desktop speech suppression, echo cancellation and automatic gain. Keep source routes through mixer edits and recover disconnected microphones without replacing the Program output track.
- Add a simple **Bass / Mid / Treble EQ** in Audio Mixer. It starts bypassed and neutral, saves on this PC, and processes Program, monitoring, recording and streaming.
- Add isolated **Windows x64 VST2 audio effect hosting**. In Audio Mixer choose **Add VST2 .dll**, select the installed effect, enable it, and open its native controls. Plugin settings save locally. ReaStream's standalone 64-bit ReaPlugs DLL can receive network audio through the plugin; configure Receive, stream name and network sender in its controls. VST3, 32-bit plugins and native hosting on macOS/Linux are not supported in this release.
- Process plugins on a bounded audio bridge with a fixed 43 ms base delay and latency-aligned dry fallback. Crashed, stalled or invalid plugins are bypassed independently. Receiver audio obeys EQ, master volume and Mute all. Inactive plugins use no native host process or audio IPC.

See [streaming recovery and audio plugins](docs/streaming-and-audio-0.6.34.md) for operation, checks and compatibility limits.

### Included from v0.6.33

- Add a **Schedule** tab for saved service rundowns. Add scene/media snapshots, prepared songs/decks, Scripture references, announcements and operator notes; rename, date, reorder, duplicate and save services. Changes save automatically on this PC. Editing or selecting items does not change the live output.
- Use **Show live**, **Previous · Live** and **Next · Live** to run the service. Navigation steps through every slide in a presentation before moving to the next item. Planned minutes and private notes help the operator; nothing advances automatically. Referenced media files must remain available on the PC.
- Animate lower thirds out when clearing Program text, hiding Scripture, hiding the lower third, or disabling Show over Program. Respect the selected Exit animation and duration; explicitly choosing None still cuts. Independent sanctuary text fades out before being removed.
- Fade Program and lower-third display windows before closing them, including removed display targets. Reopening an output cancels its pending exit. The Animation (ms) setting in Lower Third Studio also controls the display exit fade.

See [service schedules and animated exits](docs/service-schedules-and-exits.md) for the operator workflow and verification.

### Included from v0.6.32

- Keep sending video frames for still scenes, Freeze and Cut to Black without redrawing unchanged scenes. This prevents audio from accumulating behind missing video and arriving in disruptive bursts.
- Keep one continuous Program audio output through TAKE, scene/source edits, mixer changes and microphone replacement. Streaming and recording retain their own audio tracks, including when audio is enabled after starting.
- Cover brief upload stalls with a bounded recovery queue, limit audio/video interleaving delay, and automatically retry at lower bandwidth after repeated overflows when automatic recovery is enabled. Unrecoverable connection errors and exhausted network retries remain visible.
- Give YouTube chat a full-width message field, character count, and a separate responsive row for Reconnect chat and Send to YouTube. Buttons wrap to individual rows in narrow docks.
- Add a real Electron check for simultaneous stream/record continuity, and verify decoded audio, video, timing and simulated network pauses in local RTMP tests.

### Included from v0.6.31

- Fix browser H.264 passthrough timestamp collisions by retaining the original millisecond time base for variable-rate video.
- Fix delayed still-window pictures and refresh after covering/uncovering a captured browser window. Stop stale duplicate capture frames, release buffered pictures without resetting the primary decoder, and bound startup fallback.
- Correct a cadence boundary that discarded valid frames, avoid a redundant full-resolution canvas copy, and limit unrelated compositor/streamer UI updates.
- Show **Sending video** separately from YouTube's confirmed broadcast status. Connected YouTube destinations provide **Open this broadcast**, ingest/publication checks, visibility guidance and ended-broadcast detection. The default **Unlisted** visibility requires the broadcast link; choose **Public** before creating a broadcast if it should appear publicly on the channel.
- Open **Stream Setup > your YouTube destination > Open YouTube live chat** to read and send messages through the connected account. Refresh runs only while chat is open; messages send only when you press **Send to YouTube**. Chat availability and posting permission depend on the broadcast/account.

See [the streaming audit](docs/streaming-stability-audit.md) for reproduction, verification and test limits.

### Included from v0.6.30

- Reuse compatible H.264 video instead of decoding and encoding it a second time, reducing streaming CPU work. The selected encoder still applies when conversion is required; H.264 reuse can be disabled in Stream Setup.
- Scale bitrate to the selected resolution: High quality at 720p/30 uses about 2.89 Mbps video instead of 6.5 Mbps. Program and display settings remain independent.
- Reconnect with a fresh capture after an input/encoder stall. Repeated stalls reduce only the stream to 720p, up to 30 fps and lower bandwidth; Stop cancels retries. Automatic recovery is enabled by default and configurable in Stream Setup.
- Clear transient queue-overflow warnings after progress resumes, size recovery queues for both video and audio packets, and bound network writes.
- Test both video conversion and H.264 reuse against a real local RTMP receiver on every release platform. See [the streaming stability audit](docs/streaming-stability-audit.md).

### Included from v0.6.29

- Fix streaming that begins connecting, encodes zero or a few frames, then stops. Cold encoder startup has a bounded ten-second allowance; tight live queue/write limits begin after one second of video has actually been encoded.
- Configure Quick Sync for NV12 and low-delay operation, bound decoder/filter threads, disable output B-frames, and explicitly provide codec headers for FIFO/RTMP output.
- Keep startup/encoder failures visible after automatic cleanup, handle browser capture encoder errors and unexpected capture stops, and permit a fresh retry.
- Verify the actual streaming service with paced H.264/Opus input and a local RTMP receiver on every release platform. See [the streaming startup audit](docs/streaming-stability-audit.md).

### Included from v0.6.28

- Open **Controls → Settings → Graphics and video acceleration** to view detected graphics devices, choose Automatic, High-performance GPU, Power-saving GPU or Software rendering, and select a usable streaming encoder. Restart after changing the graphics preference. The OS selects the matching GPU.
- Available encoders are tested with the installed drivers: NVIDIA NVENC, Intel Quick Sync, AMD AMF, Windows Media Foundation, Apple VideoToolbox, Linux VA-API/V4L2, or CPU x264, according to the platform/runtime. Windows also has a separate native capture encoder selector. Unsupported options are disabled.
- Reduce repeated video decoding and static scene rendering. Share one low-latency hardware video encoder across local displays; Windows capture uses binary H.264 instead of a JPEG/base64 round trip for each frame, with a compatibility fallback.
- Choose Program/recording and live-display resolutions in Settings, and stream resolution in Stream Setup: HD, Full HD, QHD, 4K and 8K. Compression quality is separate from resolution. Displays and streams preserve smaller source dimensions. 8K requires compatible hardware AV1 encoding at the selected frame rate; streaming also validates the output encoder's 8K dimensions before connecting.
- Improve 60 fps capture pacing, bounded video-frame delivery, decoder recovery, and fast MP4 export without re-encoding compatible recorded video. See [the measured live-output audit](docs/live-output-audit.md) for results and hardware limits.

### Included from v0.6.18

- Reduce streaming load by sizing capture before browser encoding and delivering smaller, ordered media batches.
- Preserve initial WebM keyframes to prevent startup decoder errors and missing video.
- Bound network recovery queues and encoder stalls to prevent growing stream delay; show warnings when delivery cannot keep up.
- Encode lower-third projection images asynchronously to reduce rendering stalls.
- Verify the bundled FFmpeg's frame delivery in every desktop release build. See [streaming stability audit](docs/streaming-stability-audit.md) for evidence and testing limits.

### Included from v0.6.17

- Stop streaming without an unhandled `write EOF` error: drain the encoder input, handle late pipe errors, and ignore events from stopped encoders.
- Browse other studio tabs while streaming. Live status updates no longer repeat a previous request to focus Stream Setup.

### Included from v0.6.16

- Strip stray scripture angle delimiters, including `‹ ›` and encoded forms, while preserving verse wording and punctuation.
- Press Escape from the studio or display windows to close Program, lower-third, and Multiview displays and return to the controls.
- Verify YouTube permissions, reconnect outdated sign-ins, and explain channel live-streaming restrictions. Stream addresses and keys are filled automatically after broadcast creation.

### Included from v0.6.15

- Hide Scripture beside Show Live clears the displayed Scripture from Preview, Program, and connected outputs while retaining the passage and slides for reuse.

### Included from v0.6.14

- Replace the Scripture start/end range selectors with a Jump to verse field for the current chapter.
- Press Enter or Show Live to display the entered verse immediately in Preview and Program.
- Remember the selected Scripture Source across restarts. Importing, downloading, saving, or removing libraries does not switch sources automatically.

### Included from v0.6.13

- Hold Alt (or your chosen modifier) and drag source corners in Preview to trim before TAKE.
- Edit Source replaces media files, camera devices, capture targets, URLs, and text.
- Configure recording, TAKE, and cut-to-black hotkeys in Menu; unavailable shortcuts report an error.
- Show Live (Enter) beside Scripture selection loads and displays the passage in Preview and Program immediately.
- Previous Verse and Next Verse immediately display adjacent verses within the chapter.
- Scripture slide creation and offline saving are grouped beside passage selection.

### Included from v0.6.12

- Enter shows manual, edited, or selected lower-thirds in Preview and Program together.
- Add to Queue appends manual text without changing the current output; Shift+Enter preserves multiline editing.
- Scripture Enter fetches and publishes the requested verse in one action.
- Cleans encoded markup, footnote markers, and per-verse Scripture slide text before display.

### Included from v0.6.11

- Fixes projection startup losing its initial Program state and remaining black.
- Registers output window lifecycle handlers before loading the output page.
- Encodes Program projection frames asynchronously, with one frame in flight to limit CPU work on slower PCs.
- Refreshes frozen output periodically so newly opened projectors receive a frame.

### Included from v0.6.10

- Detects projection monitors directly and refreshes the list when screens are connected or removed.
- Adds a Refresh button in Sanctuary Displays.
- Adds scene and source visibility, lock, edit, and remove icons, plus source ordering and audio controls.
- Preserves scene visibility through saved settings and the Preview/TAKE workflow.

### Included from v0.6.9

- Adds directional drop targets that split docks into separately resizable neighboring panels.
- Keeps center drops as persistent tabs and allows an existing tab to be pulled into its own panel.
- Preserves the top-left application menu as a non-dockable area and clarifies the docking guidance in the workspace.

### Included from v0.6.8

- Removes unused media and streaming exports identified by a whole-source redundancy audit.
- Replaces duplicated recording/stream timers and RTMP URL validation with single shared implementations.
- Reuses one pointer-resize cleanup path for both dock-zone and dock-group resizing.
- Adds focused regression tests for the shared timer and RTMP validation behavior.

### Included from v0.6.7

- Consolidates streaming, recording, Stream Setup, TAKE, one highlighted Studio Mode toggle, Auto Configure, and Settings in the Controls dock.
- Expands the desktop File menu and adds reusable Profiles for complete scene and settings arrangements without exporting protected secrets.
- Adds guided YouTube and Facebook account setup inside System Settings, secure credential/token storage, account reuse, and an explicit Change Account path.
- Creates and binds YouTube broadcasts with title, visibility, category, audience, schedule, latency, DVR, auto-start/stop, and embedding choices.
- Adds an Auto-Configuration Wizard based on the venue upload speed and encoders that actually pass a local hardware test.
- Sends lyric, Scripture, and Text sources directly to Program on double-click and removes API markup or stray angle brackets from Scripture.
- Keeps one FFmpeg decoder alive through temporary RTMP output recovery, avoiding invalid mid-WebM decoder restart loops.
- Adds direct-to-disk long-service recording, local Program audio monitoring, expanded encoder compatibility, and focused regression tests.

### Included from v0.6.6

- Fixes Windows live streaming repeatedly reconnecting with an `ffmpeg.exe ENOENT` error after installation.
- Resolves the bundled FFmpeg executable from `app.asar.unpacked`, where Windows, macOS, and Linux can launch it safely.
- Applies the same packaged FFmpeg resolution to live streaming, final MP4 recording conversion, and Post Editor clip export.
- Explicitly unpacks `ffmpeg-static` during packaging and stops futile reconnect attempts when the executable is missing or cannot be launched.
- Adds regression coverage for development, Windows installed, and macOS/Linux installed paths, plus a real packaged-Windows executable check.

### Included from v0.6.5

- Makes the Cut, Fade, and Crossfade controls immediately send Preview to Program; a separate TAKE click is no longer required after choosing one.
- Keeps TAKE available with the most recently selected transition for keyboard, remote-operator, and dedicated-control workflows.
- Prevents an invalid or missing Preview scene from clearing a valid live Program scene.
- Persists every Program scene change consistently, including transition buttons, TAKE, Multiview, Program Focus, and completed manual blends.
- Removes obsolete insecure legacy stream-key records while preserving keys protected by operating-system secure storage.
- Enables stricter unused-code compilation and reports streaming shutdown failures instead of leaving rejected cleanup operations unhandled.

### Included from v0.6.4

- Separates staged Preview text from live Program text, so lyrics and Scripture can be checked privately before TAKE or **Take Text Live**.
- Enforces one managed presentation-text layer by default; staging lyrics, Scripture, or a presentation text source removes the previous managed text from Preview while leaving ordinary text sources untouched.
- Adds an explicit **Allow more than one text presentation on screen** override for intentional text layering.
- Adds a click-based Bible book, chapter, start-verse, and end-verse picker with Enter-to-load support for online and downloaded translations.
- Creates Scripture decks as one verse per slide, automatic lines per slide, or a complete-passage slide, using the existing Bible branding and animated lower-third transitions.
- Adds offline song storage with HTTPS download and TXT, Markdown, or JSON import, plus automatic lyric wrapping and selectable one-to-six lines per slide.
- Keeps Previous/Next navigation inside the selected song or Scripture deck, preventing an operator from accidentally jumping into another presentation.

### Included from v0.6.3

- Adds lyric-editor controls to insert a new slide directly after the current slide or turn every non-empty edited line into its own ordered slide.
- Adds Program Focus mode: Program fills the combined Preview/Program workspace while operating docks remain visible, and one scene click sends that scene directly live.
- Keeps the existing Full Program Only mode for an uncluttered live view with all docks hidden.
- Adds a manual live blend fader that can hold any Preview/Program mixture, reset to Program, or complete Preview into Program; timed transitions now support up to 15 seconds.
- Routes a persistent microphone or persistent source audio across every scene, while retaining per-scene audio choices.
- Replaces static audio indicators with live mono/stereo meters, master metering, warning range, and clipping alerts.
- Adds lower-third transparency, background images, separate Bible branding, editable lyric slides, and transparent dedicated output.
- Adds online/downloaded/offline Scripture libraries plus lower-third, full-screen, half-screen, 3/4-screen, and custom scene layouts.
- Adds Studio, dock-preserving Program Focus, and Full Program Only views, plus lower frame-rate choices, source crop controls, and hidden-cursor capture.
- Writes recordings to disk incrementally instead of retaining an entire long service in memory.
- Hardens settings recovery, source cleanup, crossfades, updater scheduling, streaming backpressure, browser-source validation, provider authorization, and release-tag consistency.

## Current Capabilities

### Live Production
- Captures connected displays and builds layered scenes from display, camera, image, video, and text sources.
- Provides Preview and Program buses with TAKE, CUT TO BLACK, and FREEZE controls.
- Keeps every scene/source edit isolated in Preview until TAKE or an immediate Cut, Fade, or Crossfade snapshots it into Program.
- Applies Cut, Fade, or Crossfade immediately from the Scene Transitions dock while retaining TAKE as a separate control.
- Preserves the live Program media and audio graph while Multiview is open or Preview sources are edited.
- Opens a separate Multiview from `View > Open Multiview Window` with every configured scene and camera source.
- Sends a Multiview tile to Preview on single click and directly to Program on double-click.
- Uses a compact OBS-inspired control-room layout that prioritizes Preview and Program space.
- Keeps Preview and Program at matching dimensions for a balanced studio view.
- Separates Scenes and Sources into independent docks; selecting a scene shows only its attached sources.
- Lets operators drag docks to the top, bottom, left, or right of the workspace.
- Resizes dock columns, rows, and adjacent panels by dragging their visible boundaries.
- Merges panels dropped in another dock's center into persistent tabs, or splits them into separately resizable neighboring panels when dropped on a highlighted edge.
- Reveals dock, scene, and source actions only from right-click context menus to preserve workspace space.
- Saves each operator's dock arrangement and sizes locally, with hide, restore, and Reset Workspace Layout controls.
- Provides a Preview-first Lower Third Studio for manually typed messages, downloaded/imported songs, and pasted lyrics, with automatic wrapping, selectable lines per slide, add-after, and per-line slide creation.
- Keeps staged Preview text separate from live Program text and enforces one managed presentation-text layer by default, with an explicit multi-text override.
- Supports lower-third fonts, colors, alignment, emphasis, line limits, logos, arrow-key cueing, and entrance/exit animations.
- Records the Program canvas with configurable quality, frame rate, and System/Mic/Both/None audio modes.
- Writes recording chunks directly to a temporary disk session to keep memory stable during long services.
- Saves MP4 through bundled FFmpeg, with WebM fallback when conversion fails.
- Provides global record and cut hotkeys.
- Checks GitHub Releases automatically and provides one-click download plus restart-to-install update controls.

### Scripture and Song Presentation
- Selects Scripture by Bible version, book, chapter, start verse, and end verse, with Enter-to-load and typed-reference alternatives.
- Stores multiple downloaded/imported Bible translations offline and builds an exact book/chapter/verse catalog for each library.
- Splits passages by verse, by a chosen number of display lines, or as one complete slide, with shared lower-third branding and animations.
- Downloads permitted song lyric files by HTTPS or imports TXT, Markdown, and JSON songs for reusable offline presentation decks.

### Large-Venue Outputs
- Sends the same Program feed to multiple selected sanctuary projectors or displays.
- Provides Sanctuary Displays as a movable, tab-capable dock with direct monitor discovery, automatic hot-plug updates, and manual refresh.
- Provides a separate lower-third output for confidence monitors, broadcast graphics, or dedicated screens.
- Configures lower-third position, height, background, and target display.
- Publishes Program to browser-capable displays and OBS Browser Sources over the local network.
- Supplies an installable Android/iPhone/iPad remote with PIN sign-in, Program status, scene/camera switching, text/Scripture cues, scrolling text, audio, recording, freeze, and black controls.
- Supports same-network browser control and private HTTPS access across internet connections through a configured VPN/proxy. See [Mobile Control setup](docs/mobile-control.md).
- Supports operator station names and Director, Presentation, Streaming, Audio, and Viewer roles.

### Streaming and Audio
- Consolidates Stream Start/Stop, Stream Setup, Recording, one highlighted Studio Mode toggle, Auto Configure, and Settings in the Controls dock.
- Expands the native File menu with Recordings, Logs, Scripture Libraries, App Data, and Settings, and adds reusable create/duplicate/apply/import/export studio profiles without protected secrets.
- Provides an auto-configuration wizard that uses venue upload headroom and locally tested encoders to recommend stream, FPS, audio, recording, and encoder settings.
- Streams to multiple enabled RTMP/RTMPS destinations at the same time.
- Stores platform application credentials and reusable account tokens with operating-system encryption, opens the official account chooser in the system browser, and supports explicit Change Account / Disconnect actions.
- Creates and binds YouTube broadcasts from the stream setup, including public, unlisted, or private visibility, category, made-for-kids audience, schedule, latency, DVR, auto-start/stop, and embedding choices.
- Completes a manual Live Preview Blend at 100% and automatically resets its fader while preserving every intermediate blend position.
- Stores stream keys per destination when the operator opts in.
- Reports destination-level connecting, live, reconnecting, and error states.
- Uses broadly compatible VP8 ingest and a persistent FFmpeg decoder with recoverable output queues, avoiding mid-WebM decoder respawn loops after temporary network failure.
- Supports stream presets, encoder selection, audio bitrate controls, logs, and recovery reporting.
- Mixes source-level volume controls into a master Program audio gain.
- Routes microphones and audio sources per scene or persistently across all scenes, with dynamic mono/stereo meters and clipping warnings.
- Falls back to video-only capture when an otherwise valid desktop source does not expose an audio track.

### Church Content and Integrations
- Configures a local worship-song folder or Planning Center/custom song provider.
- Configures API.Bible, Bible API, or a custom Scripture provider.
- Fetches complete selected passages with their Book/Chapter/Verse reference and cues them to the lower third.
- Sanitizes online, imported, downloaded, and saved Scripture so API markup, encoded entities, zero-width characters, and stray wrapping angle brackets never appear on Preview or Program.
- Imports or securely downloads compatible licensed Scripture JSON libraries for offline lookup and display at lower-third, full, half, 3/4, or custom scene sizes.
- Keeps provider credentials outside normal settings by referencing environment-variable names.
- Configures OpenAI, Azure OpenAI, or a custom AI-compatible provider for future captions, summaries, and highlight suggestions.
- Defaults new OpenAI-compatible setups to `gpt-5.6-sol`; the provider can be changed without rebuilding the app.

### Post-Production
- Opens a recorded video, selects start/end times, and exports an H.264/AAC MP4 clip with FFmpeg.
- Opens the exported file location from the Editor panel.

## Large-Congregation Workflow

1. Build scenes and assign display, camera, media, and text sources.
2. Open Multiview from the View menu for a wall of live scene and camera feeds.
3. Mark text sources as Standard or Lower Third.
4. Select one or more main projector targets in the Sanctuary Displays dock.
5. Select a separate lower-third display if needed.
6. Enable the Venue LAN hub for wireless browser displays or an OBS Browser Source.
7. Add and enable every streaming destination in Streaming.
8. Set per-source and master audio levels.
9. Give authorized operators the LAN operator URL and PIN.
10. Record the Program output and create clips in Editor after the service.

## Wireless Display Setup

Wireless output uses the venue LAN rather than vendor-specific casting:

- Start the LAN hub in the Venue tab.
- Open the generated Program URL on a smart display, browser device, mini PC, tablet, or wireless HDMI receiver with a browser.
- Add the same URL as an OBS Browser Source when feeding streaming software.
- Keep production devices on a dedicated wired or managed Wi-Fi network where possible.

This approach works across display brands that can show a web page. Native Miracast, AirPlay, Chromecast discovery, NDI, and SDI hardware control are not yet built in.

## Setup

```bash
npm install
npm run prepare:windows-capture
npm run dev
```

Development and release packaging require Node.js 22.12 or newer.

Build and package:

```bash
npm run build
npm run package
```

Run tests:

```bash
npm test
npm run verify:live-output
```

Windows window capture uses a bundled Windows Graphics Capture runtime, downloaded and checksum-verified by `prepare:windows-capture` and included in PC installers. It captures the selected window without the cursor, window border, or separate desktop notification windows. For meeting apps, enter full-screen video and review Preview before TAKE. Source Properties includes **Select video-only area** for fixed layouts; UI drawn inside the selected video must be hidden in the meeting app. See [the live-output audit](docs/live-output-audit.md) for verification and limits.

## Provider Configuration

Streaming OAuth application credentials are entered under **Controls > Settings > System Settings > Streaming Accounts** and protected by the operating system; administrator-managed YouTube/Facebook environment variables remain supported as a fallback. Scripture and AI provider API keys are not saved in ordinary app settings. Enter the name of an environment variable in Venue, then set that variable before starting OpenChurch Broadcast Studio. Examples:

```powershell
$env:OPENAI_API_KEY="your-key"
$env:OPENCHURCH_SCRIPTURE_API_KEY="your-key"
npm run dev
```

Provider subscriptions and licensing remain the church's responsibility. Worship lyrics and Bible translations may have display, reporting, or streaming license requirements.

## Production Notes

- Screen and system-audio capture permissions vary by operating system.
- Each recording is captured as WebM internally and converted to MP4 after stop.
- Each stream session writes a log under the app user-data `logs` directory.
- Stream keys are stored only when Remember Stream Key is enabled.
- Download the complete PDF manual from `Menu > Download User Guide`.
- Hardware encoders depend on the bundled FFmpeg build and machine drivers.
- Use wired Ethernet for the production computer and critical outputs whenever possible.

## Known Limits

- Sanctuary projector targets share their text styling and default layout, with separate media backgrounds assignable per display. The lower-third bus remains a separate auxiliary output.
- Remote operators provide focused control actions, not simultaneous collaborative scene editing or conflict resolution.
- Song and AI panels provide adapter/settings foundations; paid provider calls still require credentials, subscriptions, and any required provider review.
- AI live captions, sermon summaries, and highlight detection are not executed in v0.6.9; the current controls only prepare provider settings for a future implementation.
- The post-production editor currently provides trim/export rather than a multitrack timeline.
- Wireless receivers must support a browser or be connected through streaming software; native casting protocols are future extensions.
- Direct-to-disk recording still needs free space in the operating system's temporary directory and the selected save directory. A forced shutdown or power loss before Stop can leave the active recording incomplete; stale temporary sessions are removed when the app next starts.
- Final MP4 conversion runs after recording stops; allow time and free disk space for FFmpeg to finish long services.

## Project Structure

- `electron/` — main process, FFmpeg services, outputs, storage, IPC, and hotkeys
- `electron/preload.ts` — secure renderer bridge
- `src/renderer/` — React production interface and capture pipeline
- `src/shared/` — shared types and IPC constants
- `src/services/` — service interfaces and extension points


## Display and Audio Controls

Use the single **All outputs** row above Preview and Program to show or hide text, display the theme alone, or display the configured logo alone. **Hide Lower Third / Show Lower Third** hides or restores the entire lower third on Preview, Program, and the separate lower-third output without clearing its content.

In **Audio Mixer**, use the **Stereo / Mono** button for the Program mix. Mono combines left and right and sends the result to both speakers; Stereo preserves the channels. The setting applies to Program monitoring, recordings, and streams and is saved between sessions.

The workspace supports windows down to 640 × 480. At compact widths the displays appear above the docks, panels wrap or scroll, and controls remain reachable. Larger windows retain the resizable dock layout.


In **Sanctuary Displays**, choose **Mirror Program** to send the Program picture directly to the congregation screens. Choose **Independent Layout** to give those screens their own color, image, or looping-video background and text style. Follow live Program text (Scripture, lyrics, or scene text) or enter sanctuary-only text. Font, size, color, alignment, text position, background fit, and dimming are independent of Program. Review the sanctuary preview and select **Apply Sanctuary Layout**. The background video is muted. These layout settings are saved between sessions; recordings, streams, and the separate lower-third output keep their Program layout.

## Scrolling text

Click **Add Scrolling Text** directly in the Sources panel, or add a **Scrolling Text / Ticker** source from Add Source, for customizable announcements with four directions, speed, fonts, colors, background images, positioning, and an optional fixed logo on either side. Edit in Preview, then TAKE to Program. Scene selection shows the associated sources in both Studio Mode and Program Focus. See the [user guide](docs/OpenChurch-Broadcast-Studio-User-Guide.md#scrolling-messages-and-side-logos).
