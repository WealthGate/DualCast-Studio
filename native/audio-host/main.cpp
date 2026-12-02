// Windows x64 effect host. Plug-ins execute in this process, never Electron.
// stdin/stdout carry bounded, framed float32 stereo audio; stderr carries JSON.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objbase.h>
#include <fcntl.h>
#include <io.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <memory>
#include <string>
#include <thread>
#include <vector>
#include <xmmintrin.h>
#include "vst2-abi.h"
#include "vst3-host.h"

using namespace ocvst;
namespace {
constexpr uint32_t MaxFrames = 8192, MaxState = 64 * 1024 * 1024;
constexpr int MaxLatency = 8192;
constexpr UINT ShowEditorMessage = WM_APP + 1, SaveStateMessage = WM_APP + 2;
Effect* plugin = nullptr;
std::unique_ptr<ocvst3::EffectHost> vst3;
HMODULE module = nullptr;
HWND window = nullptr;
HANDLE doneEvent = nullptr;
std::recursive_mutex pluginMutex;
std::mutex eventMutex;
std::atomic<bool> running{true}, bypass{false};
std::atomic<uint64_t> samplePosition{0};
int sampleRate = 48000, blockSize = 512;
int audioOutput = -1;
bool editorOpen = false, initialized = false;
std::wstring statePath;
TimeInfo timeInfo{};
std::string utf8(const std::wstring& s) {
  if (s.empty()) return {};
  const int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0, nullptr, nullptr);
  std::string out(n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), out.data(), n, nullptr, nullptr);
  return out;
}
std::string escaped(const std::string& s) {
  std::string out;
  for (unsigned char c : s) {
    if (c == '"' || c == '\\') { out += '\\'; out += c; }
    else if (c >= 32) out += c;
  }
  return out;
}
void event(const std::string& value) {
  std::lock_guard<std::mutex> guard(eventMutex);
  // A dependency may leave an unfinished diagnostic line on stderr.
  fprintf(stderr, "\n%s\n", value.c_str()); fflush(stderr);
}
void fail(const std::string& reason) { event("{\"event\":\"error\",\"message\":\"" + escaped(reason) + "\"}"); }
intptr_t dispatch(int32_t op, int32_t index = 0, intptr_t value = 0, void* ptr = nullptr, float opt = 0) {
  return plugin->dispatch(plugin, op, index, value, ptr, opt);
}
void resizeEditor(int width, int height) {
  if (!window || width <= 0 || height <= 0 || width > 16384 || height > 16384) return;
  RECT rect{0, 0, width, height};
  AdjustWindowRectEx(&rect, WS_OVERLAPPEDWINDOW & ~WS_MAXIMIZEBOX, FALSE, 0);
  SetWindowPos(window, nullptr, 0, 0, rect.right - rect.left, rect.bottom - rect.top,
               SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOZORDER);
}
intptr_t callback(Effect*, int32_t op, int32_t index, intptr_t value, void* ptr, float) {
  switch (op) {
    case Version: return 2400;
    case GetSampleRate: return sampleRate;
    case GetBlockSize: return blockSize;
    case GetInputLatency: case GetOutputLatency: return blockSize;
    case GetProcessLevel: return 2;
    case GetAutomationState: return 1;
    case GetLanguage: return 1;
    case GetVendorVersion: return 1;
    case GetVendorString: if (ptr) strcpy_s((char*)ptr, 64, "OpenChurch"); return 1;
    case GetProductString: if (ptr) strcpy_s((char*)ptr, 64, "Broadcast Studio Audio Host"); return 1;
    case GetTime:
      timeInfo.samplePosition = (double)samplePosition.load();
      timeInfo.sampleRate = sampleRate;
      timeInfo.beatPosition = timeInfo.samplePosition * 2 / sampleRate;
      timeInfo.tempo = 120; timeInfo.numerator = 4; timeInfo.denominator = 4;
      timeInfo.flags = 2 | 512 | 1024 | 8192;
      return (intptr_t)&timeInfo;
    case SizeWindow:
      if (window) PostMessageW(window, WM_APP + 3, (WPARAM)index, (LPARAM)value);
      return 1;
    case IoChanged: return 0; // Bus changes require reloading the effect, never reallocating in audio.
    case CanDo:
      if (!ptr) return 0;
      return (!strcmp((char*)ptr, "sizeWindow") || !strcmp((char*)ptr, "sendVstTimeInfo")) ? 1 : 0;
    case Automate: case BeginEdit: case EndEdit: case UpdateDisplay: return 1;
    default: return 0;
  }
}
std::vector<char> readState() {
  if (statePath.empty()) return {};
  std::ifstream input(std::filesystem::path(statePath), std::ios::binary | std::ios::ate);
  if (!input) return {};
  const auto n = input.tellg();
  if (n < 16 || n > MaxState) return {};
  std::vector<char> bytes((size_t)n);
  input.seekg(0); input.read(bytes.data(), n);
  return input ? bytes : std::vector<char>{};
}
void restoreState() {
  auto bytes = readState();
  if (bytes.size() < 16) return;
  uint32_t header[4]; memcpy(header, bytes.data(), 16);
  if (header[0] != 0x3156434f || header[1] != (uint32_t)plugin->id || header[3] != bytes.size() - 16) {
    event("{\"event\":\"warning\",\"message\":\"Saved plug-in settings did not match this effect.\"}"); return;
  }
  if (header[2] == 1 && (plugin->flags & ProgramChunks)) {
    event("{\"event\":\"restoring\"}");
    dispatch(SetChunk, 1, header[3], bytes.data() + 16);
  }
  else if (header[2] == 2 && plugin->setParameter && header[3] == (uint32_t)plugin->parameters * 4) {
    event("{\"event\":\"restoring\"}");
    for (int p = 0; p < plugin->parameters; ++p) {
      float value; memcpy(&value, bytes.data() + 16 + p * 4, 4);
      if (std::isfinite(value)) plugin->setParameter(plugin, p, std::clamp(value, 0.0f, 1.0f));
    }
  }
}
void writeState(const std::vector<char>& bytes) {
  if (bytes.empty() || bytes.size() > MaxState) return;
  const std::wstring temporary = statePath + L".tmp";
  std::ofstream output(std::filesystem::path(temporary), std::ios::binary | std::ios::trunc);
  output.write(bytes.data(), bytes.size()); output.close();
  if (!output || !MoveFileExW(temporary.c_str(), statePath.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
    event("{\"event\":\"warning\",\"message\":\"Could not save plugin settings.\"}");
  else event("{\"event\":\"saved\"}");
}
void saveState() {
  if (statePath.empty() || !initialized) return;
  std::lock_guard<std::recursive_mutex> guard(pluginMutex);
  if (vst3) { writeState(vst3->save()); return; }
  std::vector<char> bytes;
  uint32_t kind = 0;
  if (plugin->flags & ProgramChunks) {
    void* data = nullptr;
    auto size = dispatch(GetChunk, 1, 0, &data);
    if (data && size > 0 && size < MaxState - 16) {
      bytes.assign((char*)data, (char*)data + size); kind = 1;
    }
  }
  if (!kind && plugin->getParameter && plugin->parameters >= 0 && plugin->parameters <= 65536) {
    bytes.resize(plugin->parameters * 4); kind = 2;
    for (int p = 0; p < plugin->parameters; ++p) {
      const float value = plugin->getParameter(plugin, p); memcpy(bytes.data() + p * 4, &value, 4);
    }
  }
  if (!kind) return;
  uint32_t header[4] = {0x3156434f, (uint32_t)plugin->id, kind, (uint32_t)bytes.size()};
  const auto* headerBytes = reinterpret_cast<const char*>(header);
  bytes.insert(bytes.begin(), headerBytes, headerBytes + sizeof(header));
  writeState(bytes);
}
void closeEditor() {
  if (!editorOpen) return;
  std::lock_guard<std::recursive_mutex> guard(pluginMutex);
  if (vst3) vst3->closeEditor(); else dispatch(EditorClose);
  editorOpen = false;
  ShowWindow(window, SW_HIDE); saveState();
  event("{\"event\":\"editor\",\"open\":false}");
}
void showEditor() {
  std::lock_guard<std::recursive_mutex> guard(pluginMutex);
  if (!editorOpen) {
    if (vst3) editorOpen = vst3->showEditor(window);
    else if (plugin && (plugin->flags & HasEditor)) {
      dispatch(EditorOpen, 0, 0, window); editorOpen = true;
      EditorRect* rect = nullptr;
      dispatch(EditorGetRect, 0, 0, &rect);
      if (rect) resizeEditor(rect->right - rect->left, rect->bottom - rect->top);
    }
    if (!editorOpen) { event("{\"event\":\"warning\",\"message\":\"Could not open the plug-in's native editor.\"}"); return; }
  }
  ShowWindow(window, SW_SHOWNORMAL); SetForegroundWindow(window);
  event("{\"event\":\"editor\",\"open\":true}");
}
LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  switch (msg) {
    case WM_CLOSE: closeEditor(); return 0;
    case ShowEditorMessage: showEditor(); return 0;
    case SaveStateMessage: saveState(); return 0;
    case WM_APP + 3: resizeEditor((int)wp, (int)lp); return 0;
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}
bool readExact(void* target, size_t size) {
  auto dest = (char*)target;
  while (size) {
    const int count = _read(_fileno(stdin), dest, (unsigned int)size);
    if (count <= 0) return false;
    size -= count; dest += count;
  }
  return true;
}
bool writeExact(const void* source, size_t size) {
  auto src = (const char*)source;
  while (size) {
    const int count = _write(audioOutput, src, (unsigned int)size);
    if (count <= 0) return false;
    size -= count; src += count;
  }
  return true;
}
void audioLoop() {
  // Denormal tails from reverbs/EQs must not consume an entire CPU core.
  _mm_setcsr(_mm_getcsr() | 0x8040);
  SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
  std::vector<float> stereo(MaxFrames * 2), result(MaxFrames * 2);
  const int pluginInputs = vst3 ? vst3->inputs : plugin->inputs;
  const int pluginOutputs = vst3 ? vst3->outputs : plugin->outputs;
  const int pluginLatency = vst3 ? vst3->delay() : std::max(plugin->latency, 0);
  const int channelCount = std::max({2, pluginInputs, pluginOutputs});
  std::vector<std::vector<float>> in(channelCount, std::vector<float>(blockSize));
  std::vector<std::vector<float>> out(channelCount, std::vector<float>(blockSize));
  std::vector<float*> inputPointers(channelCount), outputPointers(channelCount);
  for (int c = 0; c < channelCount; ++c) { inputPointers[c] = in[c].data(); outputPointers[c] = out[c].data(); }
  while (running.load()) {
    Packet packet{};
    if (!readExact(&packet, sizeof(packet))) break;
    if (packet.magic != PacketMagic || packet.bytes > MaxFrames * 8) { fail("Invalid audio packet."); break; }
    if (packet.type == 1) {
      if (!packet.bytes || packet.bytes % 8 || !readExact(stereo.data(), packet.bytes)) break;
      const uint32_t frames = packet.bytes / 8;
      if (bypass.load()) {
        std::copy_n(stereo.data(), frames * 2, result.data());
        samplePosition.fetch_add(frames);
      }
      else for (uint32_t offset = 0; offset < frames; offset += blockSize) {
        const int count = std::min((uint32_t)blockSize, frames - offset);
        for (int c = 0; c < channelCount; ++c) {
          std::fill(in[c].begin(), in[c].end(), 0.0f); std::fill(out[c].begin(), out[c].end(), 0.0f);
          if (c < 2 && c < pluginInputs) for (int f = 0; f < count; ++f)
            in[c][f] = pluginInputs == 1 ? (stereo[(offset + f) * 2] + stereo[(offset + f) * 2 + 1]) * .5f : stereo[(offset + f) * 2 + c];
        }
        {
          std::unique_lock<std::recursive_mutex> guard(pluginMutex, std::try_to_lock);
          if (!guard.owns_lock()) {
            // Vendor editor calls can hold this lock across disk or GUI work.
            // Keep transport moving while the editor finishes.
            std::copy_n(stereo.data() + offset * 2, count * 2, result.data() + offset * 2);
            samplePosition.fetch_add(count);
            continue;
          }
          if (vst3) {
            try {
              if (vst3->delay() != pluginLatency) throw std::runtime_error("The VST3 plug-in changed its latency. Enable it again to apply its settings.");
              vst3->process(inputPointers.data(), outputPointers.data(), count, samplePosition.load());
              if (vst3->delay() != pluginLatency) throw std::runtime_error("The VST3 plug-in changed its latency. Enable it again to apply its settings.");
            } catch (const std::exception& error) {
              fail(error.what());
              running.store(false); SetEvent(doneEvent); return;
            }
          } else {
            if (plugin->inputs != pluginInputs || plugin->outputs != pluginOutputs) {
              fail("The plug-in changed its audio channel layout. Reload it to use the new layout.");
              running.store(false); SetEvent(doneEvent); return;
            }
            if (std::max(plugin->latency, 0) != pluginLatency) {
              fail("The plug-in changed its processing latency. Settings were saved; reload the plug-in to align its new delay.");
              running.store(false); SetEvent(doneEvent); return;
            }
            // Older VST2 effects accumulate into the already-cleared outputs.
            const auto process = (plugin->flags & Replacing) && plugin->replace ? plugin->replace : plugin->process;
            process(plugin, inputPointers.data(), outputPointers.data(), count);
            if (std::max(plugin->latency, 0) != pluginLatency) {
              fail("The plug-in changed its processing latency. Settings were saved; reload the plug-in to align its new delay.");
              running.store(false); SetEvent(doneEvent); return;
            }
          }
        }
        for (int f = 0; f < count; ++f) for (int c = 0; c < 2; ++c) {
          const float sample = out[pluginOutputs == 1 ? 0 : c][f];
          result[(offset + f) * 2 + c] = std::isfinite(sample) ? sample : 0;
        }
        samplePosition.fetch_add(count);
      }
      if (!writeExact(&packet, sizeof(packet)) || !writeExact(result.data(), packet.bytes)) break;
    } else {
      if (packet.bytes != 0) { fail("Control packets must have no payload."); break; }
      if (packet.type == 2) PostMessageW(window, ShowEditorMessage, 0, 0);
      else if (packet.type == 3) PostMessageW(window, SaveStateMessage, 0, 0);
      else if (packet.type == 4) break;
      else if (packet.type == 5) bypass.store(packet.id != 0);
      else { fail("Unknown audio host command."); break; }
    }
  }
  running.store(false); SetEvent(doneEvent);
}
}

int wmain(int argc, wchar_t** argv) {
  std::wstring pluginPath;
  bool probe = false, openEditor = false;
  for (int i = 1; i < argc; ++i) {
    const std::wstring arg = argv[i];
    if (arg == L"--plugin" && i + 1 < argc) pluginPath = argv[++i];
    else if (arg == L"--state" && i + 1 < argc) statePath = argv[++i];
    else if (arg == L"--sample-rate" && i + 1 < argc) sampleRate = _wtoi(argv[++i]);
    else if (arg == L"--block-size" && i + 1 < argc) blockSize = _wtoi(argv[++i]);
    else if (arg == L"--probe") probe = true;
    else if (arg == L"--editor") openEditor = true;
    else { fail("Unknown or incomplete audio host argument."); return 2; }
  }
  if (!std::filesystem::path(pluginPath).is_absolute() || sampleRate < 8000 || sampleRate > 192000 || blockSize < 64 || blockSize > 8192) {
    fail("An absolute plug-in path and supported audio format are required."); return 2;
  }
  SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
  // Only our framed PCM writer may use the original stdout pipe. Effects and
  // their dependencies can log through either the CRT or Win32, even in DLL
  // initialization. Redirect both before loading any third-party code.
  audioOutput = _dup(_fileno(stdout));
  if (audioOutput == -1 || _setmode(audioOutput, _O_BINARY) == -1 ||
      _dup2(_fileno(stderr), _fileno(stdout)) == -1 ||
      !SetStdHandle(STD_OUTPUT_HANDLE, GetStdHandle(STD_ERROR_HANDLE))) {
    fail("Could not initialize the isolated audio output pipe."); return 3;
  }
  SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_SYSTEM_AWARE);
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  auto extension = std::filesystem::path(pluginPath).extension().wstring();
  std::transform(extension.begin(), extension.end(), extension.begin(), [](wchar_t c) { return static_cast<wchar_t>(towlower(c)); });
  std::string pluginName, vendorName;
  if (extension == L".vst3") {
    vst3 = std::make_unique<ocvst3::EffectHost>();
    try {
      auto preset = probe ? std::vector<char>{} : readState();
      if (!preset.empty()) event("{\"event\":\"restoring\"}");
      vst3->open(pluginPath, sampleRate, blockSize, preset, resizeEditor);
      initialized = true;
      pluginName = vst3->name; vendorName = vst3->vendor;
    } catch (const std::exception& error) { fail(error.what()); vst3.reset(); CoUninitialize(); return 3; }
  } else {
  module = LoadLibraryExW(pluginPath.c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
  if (!module) { fail("Could not load this 64-bit Windows VST2 DLL or a required dependency (Windows error " + std::to_string(GetLastError()) + ")."); return 3; }
  auto entry = (Effect* (*)(HostCallback))GetProcAddress(module, "VSTPluginMain");
  if (!entry) entry = (Effect* (*)(HostCallback))GetProcAddress(module, "main");
  if (!entry) { fail("This file is not a VST2 effect; select its 64-bit VST2 .dll version."); FreeLibrary(module); return 3; }
  plugin = entry(callback);
  if (!plugin) {
    fail("The plug-in could not initialize. Check its installation, required dependencies and license activation, then retry.");
    FreeLibrary(module); return 3;
  }
  if (plugin->magic != Magic || !plugin->dispatch) {
    fail("This DLL does not provide a valid VST2 interface. Select the installed 64-bit VST2 effect DLL.");
    FreeLibrary(module); return 3;
  }
  dispatch(Open); initialized = true;
  dispatch(SetSampleRate, 0, 0, nullptr, (float)sampleRate);
  dispatch(SetBlockSize, 0, blockSize);
  if (plugin->flags & IsSynth) {
    fail("This plug-in is a MIDI instrument. Program audio supports VST2 audio effects, including ReaStream, but does not send MIDI notes.");
    dispatch(Close); FreeLibrary(module); CoUninitialize(); return 3;
  }
  // Some valid effects do not finish populating the interface until Open.
  if ((!((plugin->flags & Replacing) && plugin->replace) && !plugin->process)
      || plugin->inputs < 0 || plugin->inputs > 64 || plugin->outputs < 1 || plugin->outputs > 64
      || plugin->parameters < 0 || plugin->parameters > 65536) {
    fail("The plug-in does not provide a supported float32 audio effect interface after initialization.");
    dispatch(Close); FreeLibrary(module); CoUninitialize(); return 3;
  }
  if (!probe) restoreState();
  char name[256]{}, vendor[256]{};
  dispatch(GetName, 0, 0, name); dispatch(GetVendor, 0, 0, vendor);
  name[255] = vendor[255] = 0;
  pluginName = name; vendorName = vendor;
  }
  const auto latency = [&]() { return vst3 ? vst3->delay() : std::max(plugin->latency, 0); };
  const auto emitReady = [&]() { event(std::string("{\"event\":\"ready\",\"protocol\":1,\"format\":\"") + (vst3 ? "vst3" : "vst2") + "\",\"name\":\"" + escaped(pluginName) + "\",\"vendor\":\"" + escaped(vendorName)
       + "\",\"inputs\":" + std::to_string(vst3 ? vst3->inputs : plugin->inputs) + ",\"outputs\":" + std::to_string(vst3 ? vst3->outputs : plugin->outputs)
       + ",\"parameters\":" + std::to_string(vst3 ? 0 : plugin->parameters) + ",\"hasEditor\":" + ((vst3 ? vst3->hasEditor() : (plugin->flags & HasEditor)) ? "true" : "false")
       + ",\"latencyFrames\":" + std::to_string(latency()) + "}"); };
  const auto unload = [&]() {
    if (vst3) vst3.reset();
    else { dispatch(Close); plugin = nullptr; FreeLibrary(module); }
  };
  if (probe) { emitReady(); unload(); CoUninitialize(); return 0; }
  WNDCLASSW wc{}; wc.hInstance = GetModuleHandleW(nullptr); wc.lpszClassName = L"OpenChurchAudioPluginEditor"; wc.lpfnWndProc = windowProc;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW); RegisterClassW(&wc);
  std::wstring title = std::filesystem::path(pluginPath).stem().wstring() + L" — OpenChurch Audio";
  window = CreateWindowExW(0, wc.lpszClassName, title.c_str(), WS_OVERLAPPEDWINDOW & ~WS_MAXIMIZEBOX,
                          CW_USEDEFAULT, CW_USEDEFAULT, 700, 500, nullptr, nullptr, wc.hInstance, nullptr);
  if (!window) { fail("Could not create the plug-in editor window."); unload(); CoUninitialize(); return 4; }
  doneEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (!doneEvent) { fail("Could not initialize the audio processing event."); unload(); DestroyWindow(window); CoUninitialize(); return 4; }
  try {
    if (vst3) { vst3->activate(); vst3->startProcessing(); }
    else { dispatch(MainsChanged, 0, 1); dispatch(StartProcess); }
  } catch (const std::exception& error) { fail(error.what()); unload(); DestroyWindow(window); CloseHandle(doneEvent); CoUninitialize(); return 3; }
  if (latency() > MaxLatency || (!vst3 && (plugin->inputs < 0 || plugin->inputs > 64 || plugin->outputs < 1 || plugin->outputs > 64))) {
    fail("The plug-in requires an unsupported channel layout or more than 8192 frames of delay. Reduce its lookahead/latency and reload it.");
    if (!vst3) { dispatch(StopProcess); dispatch(MainsChanged, 0, 0); }
    unload(); DestroyWindow(window); CloseHandle(doneEvent); CoUninitialize(); return 3;
  }
  emitReady();
  _setmode(_fileno(stdin), _O_BINARY);
  if (openEditor) showEditor();
  std::thread audio(audioLoop);
  while (running.load()) {
    MsgWaitForMultipleObjects(1, &doneEvent, FALSE, 50, QS_ALLINPUT);
    MSG msg{};
    while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
    if (editorOpen && !vst3) {
      std::unique_lock<std::recursive_mutex> guard(pluginMutex, std::try_to_lock);
      if (guard.owns_lock()) dispatch(EditorIdle);
    }
  }
  audio.join();
  closeEditor(); saveState();
  if (!vst3) { dispatch(StopProcess); dispatch(MainsChanged, 0, 0); }
  unload(); DestroyWindow(window); CloseHandle(doneEvent); CoUninitialize();
  return 0;
}
