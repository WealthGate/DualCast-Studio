import { AUDIO_WORKLET_URL, AudioPluginStatus } from "../../shared/audioPlugins";
import { createProgramAudioBus } from "./programAudioBus";
import processorUrl from "./audioPluginProcessor.js?url";

type Insert = { node: AudioWorkletNode; session?: string; replace: boolean };

export const attachAudioPluginBridge = (bus: ReturnType<typeof createProgramAudioBus>, onStatus?: (status: AudioPluginStatus) => void) => {
  const inserts = new Map<string, Insert>();
  let stopped = false;
  let revision = 0;
  let module: Promise<void> | undefined;
  const connect = (target: string, node: AudioNode | null) => {
    if (target === "master") bus.setPluginNode(node);
    else bus.setSourcePlugin(target, node);
  };
  const clear = (target: string) => {
    const insert = inserts.get(target);
    if (!insert) return;
    connect(target, null);
    insert.node.port.postMessage({ type: "stop" });
    insert.node.port.close();
    insert.node.disconnect();
    inserts.delete(target);
  };
  const failure = (target: string, session: string) => {
    void window.dualcast.configureAudioPlugin({ action: "bridge-error", target, session }).catch(() => undefined);
  };

  const apply = async (status: AudioPluginStatus) => {
    if (stopped) return;
    const token = ++revision;
    const replace = status.routing === "replace";
    bus.setPluginReplacement(replace);
    onStatus?.(status);
    const assignments = status.inserts ?? (status.running && status.session && status.activeId
      ? { master: { session: status.session, activeId: status.activeId } } : {});

    for (const [target, insert] of inserts) {
      if (assignments[target]) continue;
      if (target !== "master") clear(target);
      else if (insert.session || insert.replace !== replace) {
        // Keep the master delay across bypass so the live mix does not jump.
        insert.session = undefined;
        insert.replace = replace;
        insert.node.port.postMessage({ type: "enabled", value: false, replace });
      }
    }

    for (const [target, assignment] of Object.entries(assignments)) {
      const replacement = target === "master" && replace;
      let insert = inserts.get(target);
      if (insert?.session === assignment.session && insert.replace === replacement) continue;
      try {
        if (!insert) {
          const url = import.meta.env?.PROD && location.protocol === "file:" ? AUDIO_WORKLET_URL : processorUrl;
          module ??= bus.context.audioWorklet.addModule(url);
          await module;
          if (stopped || token !== revision) return;
          const node = new AudioWorkletNode(bus.context, "openchurch-native-plugin", {
            numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit"
          });
          insert = { node, replace: replacement };
          const mounted = insert;
          node.port.onmessage = ({ data }) => {
            if (data.type === "input" && !stopped && mounted.session)
              window.dualcast.sendAudioPluginBlock({ session: mounted.session, sequence: data.sequence, samples: data.samples });
          };
          node.onprocessorerror = () => {
            const session = mounted.session;
            clear(target);
            if (session) failure(target, session);
          };
          connect(target, node);
          inserts.set(target, insert);
        }
        insert.session = assignment.session;
        insert.replace = replacement;
        insert.node.port.postMessage({
          type: "enabled", value: true, replace: replacement,
          latencyFrames: status.plugins.find(plugin => plugin.id === assignment.activeId)?.latencyFrames ?? 0
        });
      } catch {
        if (stopped || token !== revision) return;
        clear(target);
        module = undefined;
        failure(target, assignment.session);
      }
    }
  };

  const offStatus = window.dualcast.onAudioPluginStatus(status => { void apply(status); });
  const offAudio = window.dualcast.onAudioPluginBlock(block => {
    for (const insert of inserts.values()) {
      if (insert.session !== block.session) continue;
      insert.node.port.postMessage({ type: "output", sequence: block.sequence, samples: block.samples }, [block.samples.buffer]);
      break;
    }
  });
  void window.dualcast.getAudioPluginStatus().then(status => { if (revision === 0) void apply(status); }).catch(() => undefined);
  return () => { stopped = true; revision++; offStatus(); offAudio(); for (const target of inserts.keys()) clear(target); };
};
