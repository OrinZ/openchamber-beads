"use strict";
(() => {
  // node_modules/@openchamber/sdk/dist/api-version.js
  var OPENCHAMBER_SDK_CHANNEL = "openchamber.sdk";
  var OPENCHAMBER_SDK_API_VERSION = 1;

  // node_modules/@openchamber/sdk/dist/scrollbar-style.js
  var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
  var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
  function installGuestScrollbarActivity(doc) {
    const root = doc.documentElement;
    if (root.hasAttribute("data-oc-scrollbar-activity"))
      return;
    root.setAttribute("data-oc-scrollbar-activity", "");
    const timers = /* @__PURE__ */ new WeakMap();
    doc.addEventListener("scroll", (event) => {
      const target = event.target === doc ? root : event.target;
      if (!(target instanceof Element))
        return;
      if (!target.hasAttribute("data-oc-scrolling"))
        target.setAttribute("data-oc-scrolling", "");
      const pending = timers.get(target);
      if (pending !== void 0)
        clearTimeout(pending);
      timers.set(target, setTimeout(() => {
        timers.delete(target);
        target.removeAttribute("data-oc-scrolling");
      }, 1e3));
    }, { capture: true, passive: true });
  }
  var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;

  // node_modules/@openchamber/sdk/dist/workspace.js
  var GUEST_STORAGE_KEY_MAX = 128;
  var GUEST_STORAGE_VALUE_BYTES = 65536;

  // node_modules/@openchamber/sdk/dist/shells.js
  var GUEST_SHELL_ID_MAX = 128;
  var GUEST_SHELL_OUTPUT_TAIL_MAX = 65536;

  // node_modules/@openchamber/sdk/dist/knowledge.js
  var GUEST_KNOWLEDGE_ID_MAX = 1024;

  // node_modules/@openchamber/sdk/dist/workflows.js
  var GUEST_WORKFLOW_ID_MAX = 1024;

  // node_modules/@openchamber/sdk/dist/host-errors.js
  var HostRequestError = class extends Error {
    code;
    constructor(code, message) {
      super(message);
      this.name = "HostRequestError";
      this.code = code;
    }
  };
  var requireIdentity = (value, maximum = 1024) => {
    if (!value.trim() || value.length > maximum)
      throw new HostRequestError("HOST_REJECTED", `Identity must contain 1 to ${maximum} characters.`);
  };

  // node_modules/@openchamber/sdk/dist/microphone.js
  var GUEST_MICROPHONE_SAMPLE_RATE_MIN = 8e3;
  var GUEST_MICROPHONE_SAMPLE_RATE_MAX = 192e3;
  var GUEST_MICROPHONE_OPEN_TIMEOUT_MS = 12e4;
  var createSampleQueue = (capacity) => {
    const chunks = [];
    let offset = 0;
    let queued = 0;
    return {
      push: (samples) => {
        chunks.push(samples);
        queued += samples.length;
        while (queued - offset > capacity && chunks.length > 1) {
          const dropped = chunks.shift();
          queued -= dropped?.length ?? 0;
          offset = 0;
        }
      },
      pull: (out) => {
        let written = 0;
        while (written < out.length && chunks.length > 0) {
          const head = chunks[0];
          const count = Math.min(out.length - written, head.length - offset);
          out.set(head.subarray(offset, offset + count), written);
          written += count;
          offset += count;
          if (offset >= head.length) {
            chunks.shift();
            queued -= head.length;
            offset = 0;
          }
        }
        out.fill(0, written);
      },
      clear: () => {
        chunks.length = 0;
        offset = 0;
        queued = 0;
      }
    };
  };
  var createGuestMicrophoneHost = ({ isEnabled, envelope: envelope4, nextId: nextId2, send, postClose }) => {
    let microphone = null;
    const open = async () => {
      if (microphone)
        throw new HostRequestError("HOST_REJECTED", "The microphone is already open in this frame.");
      if (!isEnabled()) {
        throw new HostRequestError("UNSUPPORTED", "This OpenChamber cannot share the microphone with extensions.");
      }
      const AudioContextCtor = globalThis.AudioContext;
      if (!(AudioContextCtor instanceof Function))
        throw new HostRequestError("UNSUPPORTED", "This frame has no Web Audio.");
      const context = new AudioContextCtor();
      if (context.sampleRate < GUEST_MICROPHONE_SAMPLE_RATE_MIN || context.sampleRate > GUEST_MICROPHONE_SAMPLE_RATE_MAX) {
        void context.close().catch(() => void 0);
        throw new HostRequestError("UNSUPPORTED", `Audio at ${context.sampleRate} Hz is not supported.`);
      }
      const resumed = context.state === "suspended" ? context.resume().catch(() => void 0) : void 0;
      const queue = createSampleQueue(Math.round(context.sampleRate / 4));
      const processor = context.createScriptProcessor(1024, 1, 1);
      processor.onaudioprocess = (event) => queue.pull(event.outputBuffer.getChannelData(0));
      const destination = context.createMediaStreamDestination();
      processor.connect(destination);
      const endedListeners = /* @__PURE__ */ new Set();
      const open2 = {
        queue,
        endedListeners,
        release: () => {
          processor.onaudioprocess = null;
          processor.disconnect();
          queue.clear();
          for (const track of destination.stream.getTracks())
            track.stop();
          void context.close().catch(() => void 0);
        }
      };
      microphone = open2;
      try {
        const result = await send({ ...envelope4, type: "microphone-open", id: nextId2(), payload: { sampleRate: context.sampleRate } }, GUEST_MICROPHONE_OPEN_TIMEOUT_MS);
        if (!result || !("opened" in result) || result.opened !== true) {
          throw new HostRequestError("HOST_REJECTED", "Host did not open the microphone.");
        }
        await resumed;
        if (microphone !== open2)
          throw new HostRequestError("DISCONNECTED", "The microphone closed while it was opening.");
      } catch (error) {
        if (microphone === open2)
          microphone = null;
        open2.release();
        postClose();
        throw error;
      }
      return {
        stream: destination.stream,
        close: () => {
          if (microphone !== open2)
            return;
          microphone = null;
          open2.release();
          postClose();
        },
        onEnded: (listener) => {
          endedListeners.add(listener);
          return () => {
            endedListeners.delete(listener);
          };
        }
      };
    };
    const handleMessage = (message) => {
      if (message.type === "microphone-audio") {
        microphone?.queue.push(message.payload.samples);
        return;
      }
      const open2 = microphone;
      if (!open2)
        return;
      microphone = null;
      open2.release();
      for (const listener of open2.endedListeners) {
        try {
          listener(message.payload.reason);
        } catch (error) {
          console.error(error);
        }
      }
    };
    const release = () => {
      if (!microphone)
        return;
      postClose();
      microphone.release();
      microphone = null;
    };
    return { open, handleMessage, release };
  };

  // node_modules/@openchamber/sdk/dist/status-controls.js
  var GUEST_STATUS_CONTROLS_MAX = 4;
  var GUEST_STATUS_CONTROL_ID = /^[a-z][a-z0-9-]{0,39}$/;
  var GUEST_STATUS_CONTROL_LABEL_MAX = 60;
  var GUEST_STATUS_CONTROL_OPTIONS_MAX = 16;
  var GUEST_STATUS_CONTROL_VALUE_MAX = 80;
  var isControlObject = (value) => Object(value) === value && !Array.isArray(value);
  var hasOnlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));
  var isLabel = (value) => String(value) === value && value.length >= 1 && value.length <= GUEST_STATUS_CONTROL_LABEL_MAX;
  var isValue = (value) => String(value) === value && value.length >= 1 && value.length <= GUEST_STATUS_CONTROL_VALUE_MAX;
  var isGuestStatusControls = (controls) => {
    if (!Array.isArray(controls) || controls.length > GUEST_STATUS_CONTROLS_MAX)
      return false;
    const ids = /* @__PURE__ */ new Set();
    for (const control of controls) {
      if (!isControlObject(control) || !GUEST_STATUS_CONTROL_ID.test(control.id) || !isLabel(control.label))
        return false;
      if (control.disabled !== void 0 && control.disabled !== true && control.disabled !== false)
        return false;
      if (ids.has(control.id))
        return false;
      ids.add(control.id);
      if (control.kind === "button") {
        if (!hasOnlyKeys(control, ["kind", "id", "label", "disabled"]))
          return false;
        continue;
      }
      if (control.kind !== "select" || !hasOnlyKeys(control, ["kind", "id", "label", "value", "options", "disabled"]))
        return false;
      if (!isValue(control.value) || !Array.isArray(control.options) || control.options.length < 1 || control.options.length > GUEST_STATUS_CONTROL_OPTIONS_MAX)
        return false;
      const values = /* @__PURE__ */ new Set();
      for (const option of control.options) {
        if (!isControlObject(option) || !hasOnlyKeys(option, ["value", "label"]) || !isValue(option.value) || !isLabel(option.label) || values.has(option.value))
          return false;
        values.add(option.value);
      }
      if (!values.has(control.value))
        return false;
    }
    return true;
  };

  // node_modules/@openchamber/sdk/dist/status-summary.js
  var GUEST_STATUS_SUMMARY_MAX = 60;
  var normalizeGuestStatusSummary = (summary) => {
    if (summary === null || summary === void 0) {
      return { ok: true, summary: null };
    }
    if (typeof summary !== "string") {
      return {
        ok: false,
        message: `Status summary must be a string of 1 to ${GUEST_STATUS_SUMMARY_MAX} characters, or null.`
      };
    }
    const trimmed = summary.trim();
    if (trimmed.length === 0) {
      return { ok: true, summary: null };
    }
    if (trimmed.length > GUEST_STATUS_SUMMARY_MAX) {
      return {
        ok: false,
        message: `Status summary must be at most ${GUEST_STATUS_SUMMARY_MAX} characters.`
      };
    }
    return { ok: true, summary: trimmed };
  };
  var guestStatusSummaryCalls = (request, nextId2, refuse, currentScope) => ({
    setStatusSummary: (summary) => {
      const scope = currentScope();
      if (scope === void 0) {
        return refuse("UNSUPPORTED", "This host does not support status summaries.");
      }
      const normalized = normalizeGuestStatusSummary(summary);
      if (!normalized.ok) {
        return refuse("HOST_REJECTED", normalized.message);
      }
      return request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "status-summary",
        id: nextId2(),
        payload: { summary: normalized.summary, scope }
      });
    }
  });

  // node_modules/@openchamber/sdk/dist/manifest.js
  var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
  var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
  var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);

  // node_modules/@openchamber/sdk/dist/session-events.js
  var GUEST_SESSION_EVENT_TYPES = [
    "turn-finished",
    "turn-failed",
    "permission-asked",
    "question-asked",
    "turn-started",
    "session-created",
    "session-archived",
    "session-deleted"
  ];
  var SESSION_EVENTS_IDLE_MS = 10 * 6e4;
  var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);

  // node_modules/@openchamber/sdk/dist/service-host.js
  var SERVICE_SCHEDULE_IDLE_MS = 10 * 6e4;
  var MENTIONS_IDLE_MS = 10 * 6e4;

  // node_modules/@openchamber/sdk/dist/file-editor.js
  var GUEST_FILE_EDITOR_CONTENT_MAX = 2e7;
  var GUEST_FILE_EDITOR_VERSION_MAX = 256;
  var fileEditorPayloadSize = (value) => "bytes" in value ? value.bytes.byteLength : value.content.length;
  var sameFileEditorDocument = (left, right) => {
    if (left.path !== right.path || left.readOnly !== right.readOnly)
      return false;
    if (left.encoding === "text" || right.encoding === "text") {
      return left.encoding === "text" && right.encoding === "text" && left.content === right.content;
    }
    if (left.bytes.byteLength !== right.bytes.byteLength)
      return false;
    for (let index = 0; index < left.bytes.byteLength; index += 1) {
      if (left.bytes[index] !== right.bytes[index])
        return false;
    }
    return true;
  };

  // node_modules/@openchamber/sdk/dist/model-picker.js
  var GUEST_MODEL_PROVIDER_ID_MAX = 128;
  var GUEST_MODEL_ID_MAX = 256;
  var GUEST_MODEL_PICK_TIMEOUT_MS = 864e5;
  var isBoundedText = (value, max) => String(value) === value && value.length > 0 && value.length <= max;
  var isGuestModelRef = (value) => value !== null && value !== void 0 && Object(value) === value && isBoundedText(value.providerID, GUEST_MODEL_PROVIDER_ID_MAX) && isBoundedText(value.modelID, GUEST_MODEL_ID_MAX);
  var isPickModelResult = (value) => Boolean(value && "model" in value && (value.model === null || isGuestModelRef(value.model)));
  var guestModelPickerCalls = (send, nextId2, refuse, hostHasPicker) => ({
    pickModel: async (request = {}) => {
      if (!hostHasPicker())
        return refuse("UNSUPPORTED", "This OpenChamber cannot show its model picker to extensions.");
      const current = request.current;
      if (current !== void 0 && !isGuestModelRef(current))
        return refuse("HOST_REJECTED", "current needs a providerID and a modelID.");
      const result = await send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "pick-model",
        id: nextId2(),
        payload: current ? { current: { providerID: current.providerID, modelID: current.modelID } } : {}
      }, GUEST_MODEL_PICK_TIMEOUT_MS);
      if (!isPickModelResult(result))
        return refuse("HOST_REJECTED", "Host did not return a model choice.");
      return result.model;
    }
  });

  // node_modules/@openchamber/sdk/dist/notify.js
  var GUEST_NOTIFY_TITLE_MAX = 120;
  var GUEST_NOTIFY_BODY_MAX = 500;
  var GUEST_NOTIFY_TAG_MAX = 128;
  var isGuestNotifyResult = (value) => Boolean(value && "delivered" in value && (value.delivered === true || value.delivered === false && "reason" in value && value.reason === "extension-disabled"));
  var guestNotifyCalls = (send, nextId2, refuse, hostSupportsNotify) => ({
    notify: async (payload) => {
      if (!hostSupportsNotify()) {
        return refuse("UNSUPPORTED", "This host does not support extension notifications.");
      }
      const title = payload.title.trim();
      if (!title || title.length > GUEST_NOTIFY_TITLE_MAX) {
        return refuse("HOST_REJECTED", `Notification title must contain 1 to ${GUEST_NOTIFY_TITLE_MAX} characters.`);
      }
      const next = { title };
      if (payload.body !== void 0) {
        const body = payload.body.trim();
        if (!body || body.length > GUEST_NOTIFY_BODY_MAX) {
          return refuse("HOST_REJECTED", `Notification body must contain 1 to ${GUEST_NOTIFY_BODY_MAX} characters.`);
        }
        next.body = body;
      }
      if (payload.tag !== void 0) {
        const tag = payload.tag.trim();
        if (!tag || tag.length > GUEST_NOTIFY_TAG_MAX) {
          return refuse("HOST_REJECTED", `Notification tag must contain 1 to ${GUEST_NOTIFY_TAG_MAX} characters.`);
        }
        next.tag = tag;
      }
      if (payload.showWhenFocused !== void 0) {
        next.showWhenFocused = payload.showWhenFocused;
      }
      const result = await send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "notify",
        id: nextId2(),
        payload: next
      });
      if (!isGuestNotifyResult(result)) {
        return refuse("HOST_REJECTED", "Host did not return a notification result.");
      }
      return result;
    }
  });

  // node_modules/@openchamber/sdk/dist/opencode-plugin.js
  var GUEST_OPENCODE_PLUGIN_OPTIONS_MAX = 32;
  var GUEST_OPENCODE_PLUGIN_OPTION_ID = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
  var GUEST_OPENCODE_PLUGIN_OPTIONS_BYTES_MAX = 65536;
  var RESERVED_OPTION_KEYS = /* @__PURE__ */ new Set(["prototype", "constructor"]);
  var isStringPrimitive = (value) => value !== null && value !== void 0 && Object(value) !== value && String(value) === value;
  var isBooleanPrimitive = (value) => value === true || value === false;
  var isOptionValue = (value) => isStringPrimitive(value) || Number.isFinite(value) || isBooleanPrimitive(value);
  var isSafePluginOptionKey = (key) => isStringPrimitive(key) && GUEST_OPENCODE_PLUGIN_OPTION_ID.test(key) && !RESERVED_OPTION_KEYS.has(key);
  var isPlainObject = (value) => {
    if (value === null || value === void 0 || Array.isArray(value) || Object(value) !== value)
      return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === null || prototype === Object.prototype;
  };
  var isOpenCodePluginOptionsObject = (value) => {
    if (!isPlainObject(value))
      return false;
    const entries = Object.entries(Object.getOwnPropertyDescriptors(value)).filter(([, descriptor]) => descriptor.enumerable);
    if (entries.length > GUEST_OPENCODE_PLUGIN_OPTIONS_MAX)
      return false;
    if (!entries.every(([key, descriptor]) => "value" in descriptor && isSafePluginOptionKey(key) && isOptionValue(descriptor.value))) {
      return false;
    }
    return new TextEncoder().encode(JSON.stringify(value)).byteLength <= GUEST_OPENCODE_PLUGIN_OPTIONS_BYTES_MAX;
  };
  var isOpenCodePluginOptionsUpdate = (value) => {
    if (!isPlainObject(value))
      return false;
    const descriptors = Object.entries(Object.getOwnPropertyDescriptors(value)).filter(([, descriptor]) => descriptor.enumerable);
    for (const [key, descriptor] of descriptors) {
      if (!("value" in descriptor))
        return false;
      if (key === "options") {
        if (descriptor.value !== void 0 && !isOpenCodePluginOptionsObject(descriptor.value))
          return false;
      } else if (key === "unset") {
        if (descriptor.value !== void 0) {
          if (!Array.isArray(descriptor.value) || descriptor.value.length > GUEST_OPENCODE_PLUGIN_OPTIONS_MAX)
            return false;
          if (!descriptor.value.every((entry) => isStringPrimitive(entry) && isSafePluginOptionKey(entry)))
            return false;
        }
      } else if (key === "replace") {
        if (descriptor.value !== void 0 && !isBooleanPrimitive(descriptor.value))
          return false;
      } else {
        return false;
      }
    }
    return true;
  };
  var isSecretsSet = (value) => Array.isArray(value) && value.length <= GUEST_OPENCODE_PLUGIN_OPTIONS_MAX && value.every((entry) => isStringPrimitive(entry) && isSafePluginOptionKey(entry));
  var isOpenCodePluginOptionsResult = (value) => Boolean(value && "kind" in value && value.kind === "opencode-plugin-options" && isOpenCodePluginOptionsObject(value.options) && isSecretsSet(value.secretsSet) && (value.applied === void 0 || isBooleanPrimitive(value.applied)));

  // node_modules/@openchamber/sdk/dist/opencode-plugin-client.js
  var envelope = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION };
  var toSnapshot = (result) => result.applied === void 0 ? { options: result.options, secretsSet: result.secretsSet } : { options: result.options, secretsSet: result.secretsSet, applied: result.applied };
  var isPlainUpdateRecord = (value) => {
    if (Array.isArray(value))
      return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === null || prototype === Object.prototype;
  };
  var isStringPrimitive2 = (value) => Object(value) !== value && String(value) === value;
  var guestOpenCodePluginOptionsCalls = ({ send, nextId: nextId2, refuse, hostSupportsOptions, emit }) => {
    const listeners = /* @__PURE__ */ new Set();
    let lastSnapshot = null;
    const calls = {
      getOpenCodePluginOptions: async () => {
        if (!hostSupportsOptions()) {
          return refuse("UNSUPPORTED", "This OpenChamber does not support OpenCode plugin options.");
        }
        const result = await send({
          ...envelope,
          type: "opencode-plugin-options-get",
          id: nextId2()
        });
        if (!isOpenCodePluginOptionsResult(result)) {
          return refuse("HOST_REJECTED", "Host did not return OpenCode plugin options.");
        }
        return toSnapshot(result);
      },
      setOpenCodePluginOptions: async (options, update) => {
        if (!hostSupportsOptions()) {
          return refuse("UNSUPPORTED", "This OpenChamber does not support OpenCode plugin options.");
        }
        if (!isOpenCodePluginOptionsObject(options)) {
          return refuse("HOST_REJECTED", "Plugin options must be a bounded JSON object with safe keys.");
        }
        const payload = { options };
        if (update !== void 0) {
          if (update === null || Object(update) !== update || !isPlainUpdateRecord(update)) {
            return refuse("HOST_REJECTED", "Plugin options update settings must be a plain object.");
          }
          const updateEntries = Object.entries(Object.getOwnPropertyDescriptors(update)).filter(([, descriptor]) => descriptor.enumerable);
          for (const [key, descriptor] of updateEntries) {
            if (!("value" in descriptor) || key !== "unset" && key !== "replace") {
              return refuse("HOST_REJECTED", "Plugin options update only supports unset and replace.");
            }
          }
          if (update.unset !== void 0)
            payload.unset = update.unset;
          if (update.replace !== void 0)
            payload.replace = update.replace;
        }
        if (!isOpenCodePluginOptionsUpdate(payload)) {
          return refuse("HOST_REJECTED", "Plugin options update is invalid.");
        }
        const result = await send({
          ...envelope,
          type: "opencode-plugin-options-set",
          id: nextId2(),
          payload
        });
        if (!isOpenCodePluginOptionsResult(result)) {
          return refuse("HOST_REJECTED", "Host did not return updated OpenCode plugin options.");
        }
        return toSnapshot(result);
      },
      onOpenCodePluginOptions: (listener) => {
        listeners.add(listener);
        if (lastSnapshot)
          listener(lastSnapshot);
        return () => {
          listeners.delete(listener);
        };
      }
    };
    return {
      calls,
      push: ({ payload }) => {
        if (!isOpenCodePluginOptionsObject(payload.options) || !Array.isArray(payload.secretsSet) || !payload.secretsSet.every((entry) => isStringPrimitive2(entry) && isSafePluginOptionKey(entry))) {
          return;
        }
        const snapshot = payload.applied === void 0 ? { options: payload.options, secretsSet: payload.secretsSet } : { options: payload.options, secretsSet: payload.secretsSet, applied: payload.applied };
        lastSnapshot = snapshot;
        emit(listeners, snapshot);
      },
      dispose: () => {
        listeners.clear();
        lastSnapshot = null;
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/host-ready.js
  var guestReadyCalls = (listeners, lastReady) => {
    const onReady = (listener) => {
      listeners.add(listener);
      const ready = lastReady();
      if (ready)
        listener(ready);
      return () => {
        listeners.delete(listener);
      };
    };
    const onLocale = (listener) => {
      let delivered = null;
      return onReady((context) => {
        if (context.locale === delivered)
          return;
        delivered = context.locale;
        listener(context.locale);
      });
    };
    return { onReady, onLocale };
  };

  // node_modules/@openchamber/sdk/dist/popover.js
  var GUEST_POPOVER_ID = /^[A-Za-z0-9_-]{1,80}$/;
  var GUEST_POPOVER_COORDINATE_MAX = 1e5;
  var GUEST_POPOVER_WIDTH_MIN = 160;
  var GUEST_POPOVER_WIDTH_MAX = 640;
  var GUEST_POPOVER_HEIGHT_MIN = 48;
  var GUEST_POPOVER_HEIGHT_MAX = 480;
  var GUEST_POPOVER_DATA_MAX = 16e3;
  var GUEST_POPOVER_DATA_DEPTH_MAX = 32;
  var GUEST_POPOVER_SIDES = ["left", "right", "top", "bottom"];
  var hasBoundedJsonTree = (value, depth = 0, budget = { remaining: GUEST_POPOVER_DATA_MAX }) => {
    if (--budget.remaining < 0 || depth >= GUEST_POPOVER_DATA_DEPTH_MAX)
      return false;
    if (value === null)
      return true;
    const children = Array.isArray(value) ? value : Object(value) === value ? Object.values(value) : [];
    for (const item of children) {
      if (!hasBoundedJsonTree(item, depth + 1, budget))
        return false;
    }
    return true;
  };
  var isFiniteJson = (value) => {
    if (value === null || value === true || value === false)
      return true;
    if (Array.isArray(value))
      return Object.keys(value).every((key) => /^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length) && value.every(isFiniteJson);
    if (Object(value) === value) {
      const prototype = Object.getPrototypeOf(value);
      return (prototype === null || prototype === Object.prototype) && Object.values(value).every(isFiniteJson);
    }
    return String(value) === value || Number.isFinite(value);
  };
  var isGuestPopoverRequest = (request) => {
    try {
      if (String(request.id) !== request.id || !GUEST_POPOVER_ID.test(request.id) || !Number.isFinite(request.anchor.x) || Math.abs(request.anchor.x) > GUEST_POPOVER_COORDINATE_MAX || !Number.isFinite(request.anchor.y) || Math.abs(request.anchor.y) > GUEST_POPOVER_COORDINATE_MAX || !Number.isFinite(request.anchor.width) || !Number.isFinite(request.anchor.height) || request.anchor.width <= 0 || request.anchor.height <= 0 || request.anchor.width > GUEST_POPOVER_COORDINATE_MAX || request.anchor.height > GUEST_POPOVER_COORDINATE_MAX || !Number.isInteger(request.width) || request.width < GUEST_POPOVER_WIDTH_MIN || request.width > GUEST_POPOVER_WIDTH_MAX || !Number.isInteger(request.height) || request.height < GUEST_POPOVER_HEIGHT_MIN || request.height > GUEST_POPOVER_HEIGHT_MAX || request.side !== void 0 && !GUEST_POPOVER_SIDES.includes(request.side) || request.focus !== void 0 && request.focus !== true && request.focus !== false || !hasBoundedJsonTree(request.data) || !isFiniteJson(request.data))
        return false;
      return JSON.stringify(request.data).length <= GUEST_POPOVER_DATA_MAX;
    } catch {
      return false;
    }
  };
  var guestPopoverBlockName = (ready) => ready?.surface === "block" && ready.block?.placement === "popover" ? ready.block.name : null;
  var guestPopoverEscapeHandler = (ready, close) => (event) => {
    if (!("key" in event) || event.key !== "Escape")
      return;
    const frame = ready();
    const id = frame?.surface === "popover" ? frame.popover?.id : guestPopoverBlockName(frame);
    if (!id)
      return;
    event.preventDefault();
    close(id);
  };

  // node_modules/@openchamber/sdk/dist/navigation.js
  var GUEST_COMMIT_SHA = /^[0-9a-f]{7,64}$/i;
  var isGuestCommitSha = (value) => GUEST_COMMIT_SHA.test(value);
  var GUEST_WALKTHROUGH_BASE_MAX = 255;
  var guestNavigationCalls = (request, nextId2, refuse) => ({
    openSurface: (surfaceId, options) => request({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "open-surface",
      id: nextId2(),
      payload: options === void 0 ? { surfaceId } : { surfaceId, options }
    }),
    openCommit: (sha) => isGuestCommitSha(sha) ? request({ channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION, type: "open-commit", id: nextId2(), payload: { sha } }) : refuse("Commit id must be 7 to 64 hex characters."),
    openWalkthrough: ({ base }) => {
      const trimmed = base.trim();
      if (!trimmed || trimmed.length > GUEST_WALKTHROUGH_BASE_MAX)
        return refuse(`Base must contain 1 to ${GUEST_WALKTHROUGH_BASE_MAX} characters.`);
      return request({ channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION, type: "open-walkthrough", id: nextId2(), payload: { base: trimmed } });
    }
  });

  // node_modules/@openchamber/sdk/dist/page-dirty.js
  var GUEST_PAGE_DIRTY_REASON_MAX = 200;
  var isUnsafeReasonCode = (code) => code <= 31 || code >= 127 && code <= 159 || code === 1564 || code === 8206 || code === 8207 || code >= 8234 && code <= 8238 || code >= 8294 && code <= 8297;
  var normalizePageDirtyReason = (value) => {
    if (value === void 0 || String(value) !== value)
      return void 0;
    let scrubbed = "";
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      scrubbed += isUnsafeReasonCode(code) ? " " : value[index];
    }
    const cleaned = scrubbed.replace(/\s+/g, " ").trim().slice(0, GUEST_PAGE_DIRTY_REASON_MAX).trim();
    return cleaned.length > 0 ? cleaned : void 0;
  };
  var normalizePageDirtyState = (state2) => {
    if (!state2.dirty)
      return { dirty: false };
    const reason = normalizePageDirtyReason(state2.reason);
    return reason ? { dirty: true, reason } : { dirty: true };
  };
  var createPageDirtyClient = (options) => {
    let pending = null;
    let lastSent = null;
    const transmit = (normalized) => {
      if (!options.canPost() || !options.isSupported())
        return;
      if (lastSent && lastSent.dirty === normalized.dirty && lastSent.reason === normalized.reason)
        return;
      lastSent = { dirty: normalized.dirty, reason: normalized.reason };
      options.post({ ...options.envelope, type: "page-dirty", payload: normalized });
    };
    return {
      report: (state2) => {
        if (!options.canPost() || !state2 || state2.dirty !== true && state2.dirty !== false)
          return;
        const normalized = normalizePageDirtyState(state2);
        if (!options.hasReady()) {
          pending = normalized;
          return;
        }
        transmit(normalized);
      },
      onReady: (supported) => {
        if (!supported) {
          pending = null;
          lastSent = null;
          return;
        }
        if (pending !== null) {
          const queued = pending;
          pending = null;
          transmit(queued);
        }
      },
      dispose: () => {
        pending = null;
        lastSent = null;
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/items.js
  var isGuestAttachItem = (item) => item !== null && (item.kind === void 0 || item.kind === "issue" || item.kind === "pull");

  // node_modules/@openchamber/sdk/dist/contract.js
  var GUEST_BLOCK_ANSWER_MAX = 2e3;
  var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
  var isStartSessionResult = (value) => Boolean(value && "sessionId" in value);
  var isPromptResult = (value) => Boolean(value && "sent" in value && !("sessionId" in value));
  var GUEST_TOAST_MAX = 500;
  var GUEST_CLIPBOARD_TEXT_MAX = 32e3;
  var GUEST_COMPOSE_TEXT_MAX = 16e3;
  var GUEST_ATTACH_ID_MAX = 128;
  var GUEST_ATTACH_TITLE_MAX = 200;
  var GUEST_ATTACH_URL_MAX = 2e3;
  var GUEST_ATTACH_TEXT_MAX = 16e3;
  var GUEST_ATTACH_AUTHOR_MAX = 80;
  var GUEST_ATTACH_BRANCH_MAX = 200;
  var GUEST_ATTACH_DATA_MAX = 16e3;
  var GUEST_REQUEST_PATH_MAX = 2e3;
  var GUEST_REQUEST_TIMEOUT_MS = 2e4;
  var GUEST_FILE_PATH_MAX = 1024;
  var GUEST_FILE_CONTENT_MAX = 2e6;
  var GUEST_GENERATE_PROMPT_MAX = 64e3;
  var GUEST_GENERATE_SYSTEM_MAX = 8e3;
  var GUEST_GENERATE_OUTPUT_TOKENS_MAX = 4e3;
  var GUEST_GENERATE_TIMEOUT_MS = 96e4;
  var GUEST_GENERATE_LATE_KEEP_MS = 60 * 6e4;
  var GUEST_BADGE_MAX = 999;
  var GUEST_FRAME_HEIGHT_MAX = 1e4;
  var GUEST_RESOLVE_ERROR_MAX = 500;
  var GUEST_TRACKER_ID_MAX = 1024;
  var GUEST_TRACKER_QUERY_MAX = 512;
  var GUEST_TRACKER_CURSOR_MAX = 2048;
  var GUEST_TRACKER_STATE_MAX = 32;
  var GUEST_TRACKER_TIMEOUT_MS = 12e4;
  var HOST_REQUEST_ERROR_CODES = [
    "HOST_UNAVAILABLE",
    "HOST_TIMEOUT",
    "HOST_REJECTED",
    "DISCONNECTED",
    "DISABLED",
    "BAD_PATH",
    "NO_INTEGRATION",
    "NO_SERVICE",
    "SERVICE_FAILED",
    "REQUEST_FAILED",
    "RESPONSE_TOO_LARGE",
    "NO_SESSION",
    "SESSION_BUSY",
    "NOT_GRANTED",
    "NO_DIRECTORY",
    "NOT_FOUND",
    "FILE_TOO_LARGE",
    "DENIED",
    "NO_MODEL",
    "MODEL_FAILED",
    "TOO_MANY_NOTIFICATIONS",
    "UNSUPPORTED"
  ];
  var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
  var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
  var isHostRequestErrorCode = (value) => hostRequestErrorCodeSet.has(value);
  var resolveHostRequestErrorCode = (value) => value && isHostRequestErrorCode(value) ? value : "HOST_REJECTED";
  var isJsonValue = (value) => {
    if (value === void 0)
      return false;
    if (value === null || value === true || value === false)
      return true;
    if (String(value) === value)
      return true;
    if (Number(value) === value)
      return Number.isFinite(value);
    if (Array.isArray(value))
      return value.every(isJsonValue);
    if (Object(value) === value)
      return Object.values(value).every(isJsonValue);
    return false;
  };
  var isAttachData = (value) => isJsonValue(value) && JSON.stringify(value).length <= GUEST_ATTACH_DATA_MAX;
  var clampBranch = (value) => value?.trim().slice(0, GUEST_ATTACH_BRANCH_MAX) ?? "";
  var clampAttachRequest = (request) => {
    const id = request.id.trim().slice(0, GUEST_ATTACH_ID_MAX);
    const title = request.title.trim().slice(0, GUEST_ATTACH_TITLE_MAX);
    const url = request.url.trim().slice(0, GUEST_ATTACH_URL_MAX);
    const text = request.text?.trim().slice(0, GUEST_ATTACH_TEXT_MAX);
    const author = request.author?.trim().slice(0, GUEST_ATTACH_AUTHOR_MAX);
    const kind = request.kind === "pull" ? "pull" : "issue";
    const next = {
      providerId: request.providerId.trim(),
      id,
      title: title || id,
      url,
      kind
    };
    if (text) {
      next.text = text;
    }
    if (author) {
      next.author = author;
    }
    if (kind === "pull") {
      const head = clampBranch(request.branches?.head);
      const base = clampBranch(request.branches?.base);
      if (head && base) {
        next.branches = { head, base };
      }
    }
    if (isAttachData(request.data)) {
      next.data = request.data;
    }
    return next;
  };
  var clampStartSessionRequest = (request) => {
    const next = clampAttachRequest(request);
    if (request.projectId)
      next.projectId = request.projectId;
    if (request.navigation)
      next.navigation = request.navigation;
    if (request.worktree) {
      next.worktree = request.worktree;
    }
    return next;
  };
  var clampPromptRequest = (request) => {
    const next = {
      text: request.text.trim().slice(0, GUEST_COMPOSE_TEXT_MAX)
    };
    if (request.send) {
      next.send = true;
    }
    return next;
  };
  var clampBadgeCount = (count) => {
    if (count === null || !Number.isFinite(count))
      return null;
    return Math.min(GUEST_BADGE_MAX, Math.max(0, Math.round(count)));
  };
  var clampFrameHeight = (height) => {
    if (!Number.isFinite(height))
      return 0;
    return Math.min(GUEST_FRAME_HEIGHT_MAX, Math.max(0, Math.ceil(height)));
  };
  var isGuestFilePath = (value) => value.length > 0 && value.length <= GUEST_FILE_PATH_MAX && !value.includes("\0") && !value.includes("\\");
  var isGuestRequestPath = (value) => {
    if (!value.startsWith("/") || value.includes("\0") || value.includes("\\") || value.includes("://")) {
      return false;
    }
    if (value.length > GUEST_REQUEST_PATH_MAX) {
      return false;
    }
    const segments = value.split("/");
    return !segments.some((segment) => segment === "." || segment === "..");
  };
  var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
  var isServiceStatusResult = (value) => Boolean(value && "status" in value && serviceStatusSet.has(String(value.status)) && !("body" in value));
  var isFileReadResult = (value) => Boolean(value && "content" in value && String(value.content) === value.content);
  var isFileWriteResult = (value) => Boolean(value && "written" in value && value.written === true);
  var isFileListResult = (value) => Boolean(value && "entries" in value && Array.isArray(value.entries));
  var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);
  var isFileStatResult = (value) => Boolean(value && "kind" in value && "size" in value && fileStatKindSet.has(String(value.kind)) && Number.isFinite(value.size));
  var isGenerateResult = (value) => Boolean(value && "text" in value && String(value.text) === value.text && !("status" in value));
  var HOST_PUSH_TYPES = /* @__PURE__ */ new Set([
    "workspace",
    "shells",
    "knowledge",
    "workflow-runs",
    "ready",
    "directory",
    "session",
    "connection",
    "settings",
    "opencode-plugin-options",
    "session-lifecycle",
    "item",
    "resolve",
    "action",
    "service-event",
    "status-control-event",
    "popover-closed",
    "file-open",
    "file-snapshot",
    "file-saved",
    "generate-late",
    "microphone-audio",
    "microphone-ended"
  ]);
  var asWireRecord = (data) => Object(data) === data ? data : null;
  var isNonEmptyString = (value) => String(value) === value && value.length > 0;
  var readResultMessage = (wire) => {
    if (!isNonEmptyString(wire.id))
      return null;
    if (wire.ok === true) {
      const message = {
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "result",
        id: wire.id,
        ok: true
      };
      if (Object(wire.payload) === wire.payload) {
        message.payload = wire.payload;
      }
      return message;
    }
    if (wire.ok === false && isNonEmptyString(wire.error)) {
      return {
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "result",
        id: wire.id,
        ok: false,
        error: wire.error,
        code: resolveHostRequestErrorCode(isNonEmptyString(wire.code) ? wire.code : void 0)
      };
    }
    return null;
  };
  var readHostMessage = (data) => {
    const wire = asWireRecord(data);
    if (!wire || wire.channel !== OPENCHAMBER_SDK_CHANNEL || wire.v !== OPENCHAMBER_SDK_API_VERSION)
      return null;
    if (wire.type === "result")
      return readResultMessage(wire);
    if (!HOST_PUSH_TYPES.has(String(wire.type)) || Object(wire.payload) !== wire.payload)
      return null;
    return wire;
  };

  // node_modules/@openchamber/sdk/dist/session-links.js
  var guestSessionLinkCalls = (request, nextId2, refuse, hostSupportsTargets) => {
    const envelope4 = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION };
    const badTarget = (sessionId) => sessionId !== void 0 && (!sessionId.trim() || sessionId.length > 1024);
    const unsupported = () => refuse("UNSUPPORTED", "This OpenChamber cannot target a session or remove a link.");
    return {
      sessionLink: (payload) => {
        if (badTarget(payload.sessionId))
          return refuse("HOST_REJECTED", "Identity must contain 1 to 1024 characters.");
        if (payload.sessionId !== void 0 && !hostSupportsTargets())
          return unsupported();
        return request({ ...envelope4, type: "session-link", id: nextId2(), payload: { ...clampAttachRequest(payload), sessionId: payload.sessionId } });
      },
      sessionUnlink: ({ url, sessionId }) => {
        if (badTarget(sessionId))
          return refuse("HOST_REJECTED", "Identity must contain 1 to 1024 characters.");
        if (!hostSupportsTargets())
          return unsupported();
        const address = url.trim().slice(0, GUEST_ATTACH_URL_MAX);
        if (!address)
          return refuse("BAD_PATH", "A link URL is required.");
        return request({ ...envelope4, type: "session-unlink", id: nextId2(), payload: { url: address, sessionId } });
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/service-bytes.js
  var GUEST_SERVICE_BYTES_MAX = 67108864;
  var GUEST_SERVICE_BYTES_TIMEOUT_MS = 3e5;
  var isGuestRequestResult = (value) => Boolean(value && "status" in value && "body" in value && Number.isInteger(value.status));
  var isGuestServiceBytesResult = (value) => Boolean(value && "status" in value && "bytes" in value && Number.isInteger(value.status) && value.bytes instanceof Uint8Array);
  var guestServiceRequestCall = (send, nextId2, refuse, rejectBadPath2, hostMovesBytes) => {
    async function serviceRequest(payload) {
      if (!isGuestRequestPath(payload.path))
        return rejectBadPath2();
      const wantsBytes = payload.responseType === "bytes";
      const binary = payload.bytes !== void 0 || wantsBytes;
      if (binary && !hostMovesBytes()) {
        return refuse("UNSUPPORTED", "This OpenChamber cannot move bytes between a panel and its service.");
      }
      if (payload.bytes !== void 0) {
        if (!(payload.bytes instanceof Uint8Array) || payload.body !== void 0 || payload.method === "GET") {
          return refuse("HOST_REJECTED", "Send bytes as a Uint8Array, without a body, on a method other than GET.");
        }
        if (payload.bytes.byteLength > GUEST_SERVICE_BYTES_MAX) {
          return refuse("FILE_TOO_LARGE", `Bytes are over ${GUEST_SERVICE_BYTES_MAX}.`);
        }
      }
      const message = {
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "service-request",
        id: nextId2(),
        payload
      };
      const result = await (binary ? send(message, GUEST_SERVICE_BYTES_TIMEOUT_MS) : send(message));
      if (wantsBytes) {
        if (isGuestServiceBytesResult(result))
          return result;
      } else if (isGuestRequestResult(result)) {
        return result;
      }
      return refuse("HOST_REJECTED", "Host service request result was empty.");
    }
    return serviceRequest;
  };

  // node_modules/@openchamber/sdk/dist/project-icon.js
  var isGuestProjectIcon = (value) => {
    if (!value || Object(value) !== value)
      return false;
    const icon2 = value;
    if (icon2.kind === "image") {
      const mime = String(icon2.mime);
      const dataUrl = String(icon2.dataUrl);
      const background = icon2.background === null ? null : String(icon2.background);
      return mime === icon2.mime && mime.length > 0 && dataUrl === icon2.dataUrl && dataUrl.startsWith("data:") && (background === null || background === icon2.background);
    }
    if (icon2.kind === "symbol") {
      const symbol = String(icon2.symbol);
      const color = icon2.color === null ? null : String(icon2.color);
      return symbol === icon2.symbol && symbol.length > 0 && (color === null || color === icon2.color);
    }
    return false;
  };

  // node_modules/@openchamber/sdk/dist/workspace-client.js
  var guestWorkspaceCalls = (send, nextId2, requireIdentity2, refuse) => {
    const envelope4 = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION };
    const readWorkspace = async (query) => {
      if (query.kind !== "projects")
        requireIdentity2(query.projectId);
      const result = await send({ ...envelope4, type: "workspace-read", id: nextId2(), payload: query });
      if (!result || !("kind" in result) || !("state" in result) || result.kind !== query.kind)
        return refuse("Host did not return workspace data.");
      return result;
    };
    return {
      listProjects: async () => {
        const result = await readWorkspace({ kind: "projects" });
        if (result.kind !== "projects")
          return refuse("Expected projects.");
        return result;
      },
      getProjectIcon: async (projectId) => {
        requireIdentity2(projectId);
        const result = await send({ ...envelope4, type: "project-icon", id: nextId2(), payload: { projectId } });
        if (!isGuestProjectIcon(result))
          return refuse("Host did not return a project icon.");
        return result;
      },
      listWorktrees: async (projectId) => {
        const result = await readWorkspace({ kind: "worktrees", projectId });
        if (result.kind !== "worktrees")
          return refuse("Expected worktrees.");
        return result;
      },
      listSessions: async (projectId) => {
        const result = await readWorkspace({ kind: "sessions", projectId });
        if (result.kind !== "sessions")
          return refuse("Expected sessions.");
        return result;
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/knowledge-client.js
  var envelope2 = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION };
  var isCount = (value) => Number.isSafeInteger(value) && value >= 0;
  var validSnapshot = (snapshot) => Array.isArray(snapshot.plans) && Array.isArray(snapshot.todos) && isCount(snapshot.plansTotal) && isCount(snapshot.todosTotal) && (snapshot.complete === true || snapshot.complete === false) && ["ready", "loading", "error"].includes(snapshot.state);
  var guestKnowledgeCalls = ({ send, post, nextId: nextId2, isDisposed, emit }) => {
    const listeners = /* @__PURE__ */ new Map();
    const calls = {
      listKnowledge: async (projectId, options) => {
        requireIdentity(projectId, GUEST_KNOWLEDGE_ID_MAX);
        const { plansOffset, todosOffset } = options ?? {};
        if ([plansOffset, todosOffset].some((offset) => offset !== void 0 && !isCount(offset))) {
          throw new HostRequestError("HOST_REJECTED", "Knowledge offsets must be non-negative safe integers.");
        }
        const result = await send({ ...envelope2, type: "knowledge-list", id: nextId2(), payload: { projectId, plansOffset, todosOffset } });
        if (!result || !("kind" in result) || result.kind !== "knowledge" || result.projectId !== projectId || !validSnapshot(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return project knowledge.");
        }
        return result;
      },
      onKnowledge: async (projectId, listener) => {
        requireIdentity(projectId, GUEST_KNOWLEDGE_ID_MAX);
        const subscriptionId = nextId2();
        const unsubscribe = () => {
          if (!listeners.delete(subscriptionId) || isDisposed())
            return;
          post({ ...envelope2, type: "knowledge-unsubscribe", id: nextId2(), payload: { subscriptionId } });
        };
        listeners.set(subscriptionId, (snapshot) => {
          if (snapshot?.kind === "knowledge" && snapshot.projectId === projectId && validSnapshot(snapshot))
            listener(snapshot);
        });
        try {
          await send({ ...envelope2, type: "knowledge-subscribe", id: nextId2(), payload: { subscriptionId, projectId } });
        } catch (error) {
          unsubscribe();
          throw error;
        }
        return unsubscribe;
      },
      readKnowledgePlan: async (projectId, planId) => {
        requireIdentity(projectId, GUEST_KNOWLEDGE_ID_MAX);
        requireIdentity(planId, GUEST_KNOWLEDGE_ID_MAX);
        const result = await send({ ...envelope2, type: "knowledge-read-plan", id: nextId2(), payload: { projectId, planId } });
        if (!result || !("id" in result) || result.id !== planId || !("title" in result) || String(result.title) !== result.title || !("body" in result) || String(result.body) !== result.body) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return a project plan.");
        }
        return { id: result.id, title: result.title, body: result.body };
      },
      openKnowledgePlan: async (projectId, planId) => {
        requireIdentity(projectId, GUEST_KNOWLEDGE_ID_MAX);
        requireIdentity(planId, GUEST_KNOWLEDGE_ID_MAX);
        await send({ ...envelope2, type: "knowledge-open-plan", id: nextId2(), payload: { projectId, planId } });
      }
    };
    return {
      calls,
      push: ({ payload }) => {
        const listener = listeners.get(payload.subscriptionId);
        if (listener)
          emit([listener], payload.snapshot);
      },
      dispose: () => {
        for (const subscriptionId of listeners.keys()) {
          post({ ...envelope2, type: "knowledge-unsubscribe", id: nextId2(), payload: { subscriptionId } });
        }
        listeners.clear();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/workflows-client.js
  var envelope3 = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION };
  var snapshotFor = (value, sessionId) => Boolean(value && "kind" in value && value.kind === "workflow-runs" && value.sessionId === sessionId && Array.isArray(value.runs) && Number.isSafeInteger(value.runsTotal) && value.runsTotal >= 0 && (value.complete === true || value.complete === false) && ["loading", "ready", "error", "unavailable"].includes(value.state));
  var guestWorkflowsCalls = ({ send, post, nextId: nextId2, isDisposed, emit }) => {
    const listeners = /* @__PURE__ */ new Map();
    const postUnsubscribe = (subscriptionId) => post({
      ...envelope3,
      type: "workflow-runs-unsubscribe",
      id: nextId2(),
      payload: { subscriptionId }
    });
    const calls = {
      listWorkflowRuns: async (sessionId, options) => {
        requireIdentity(sessionId, GUEST_WORKFLOW_ID_MAX);
        const { runsOffset } = options ?? {};
        if (runsOffset !== void 0 && (!Number.isSafeInteger(runsOffset) || runsOffset < 0)) {
          throw new HostRequestError("HOST_REJECTED", "Workflow run offset must be a non-negative safe integer.");
        }
        const result = await send({ ...envelope3, type: "workflow-runs-list", id: nextId2(), payload: { sessionId, runsOffset } });
        if (!snapshotFor(result, sessionId)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return workflow runs for that session.");
        }
        return result;
      },
      onWorkflowRuns: async (sessionId, listener) => {
        requireIdentity(sessionId, GUEST_WORKFLOW_ID_MAX);
        const subscriptionId = nextId2();
        const unsubscribe = () => {
          if (listeners.delete(subscriptionId) && !isDisposed())
            postUnsubscribe(subscriptionId);
        };
        listeners.set(subscriptionId, { sessionId, listener });
        try {
          await send({ ...envelope3, type: "workflow-runs-subscribe", id: nextId2(), payload: { subscriptionId, sessionId } });
        } catch (error) {
          unsubscribe();
          throw error;
        }
        return unsubscribe;
      },
      openWorkflowRun: async (sessionId, runId) => {
        requireIdentity(sessionId, GUEST_WORKFLOW_ID_MAX);
        requireIdentity(runId, GUEST_WORKFLOW_ID_MAX);
        await send({ ...envelope3, type: "workflow-run-open", id: nextId2(), payload: { sessionId, runId } });
      }
    };
    return {
      calls,
      push: ({ payload }) => {
        const entry = listeners.get(payload.subscriptionId);
        if (!entry || !snapshotFor(payload.snapshot, entry.sessionId))
          return;
        if (payload.terminal === true)
          listeners.delete(payload.subscriptionId);
        emit([entry.listener], payload.snapshot);
      },
      dispose: () => {
        for (const subscriptionId of listeners.keys())
          postUnsubscribe(subscriptionId);
        listeners.clear();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/host-read-client.js
  var guestReadCalls = (transport) => {
    const knowledge = guestKnowledgeCalls(transport);
    const workflows = guestWorkflowsCalls(transport);
    return {
      calls: { ...knowledge.calls, ...workflows.calls },
      push: (message) => {
        if (message.type === "knowledge")
          knowledge.push(message);
        else
          workflows.push(message);
      },
      dispose: () => {
        knowledge.dispose();
        workflows.dispose();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/tracker-provider-items.js
  var TRACKER_PROVIDER_LIST_MAX = 100;
  var TRACKER_PROVIDER_FIELDS_MAX = 20;
  var TRACKER_PROVIDER_FIELD_LABEL_MAX = 128;
  var TRACKER_PROVIDER_FIELD_VALUE_MAX = 1024;

  // node_modules/@openchamber/sdk/dist/tracker-reads.js
  var isPeopleFilter = (value) => value === "any" || value === "me" || value === "created";
  var isPriorityFilter = (value) => value === "all" || value === "none" || value === "urgent" || value === "high" || value === "medium" || value === "low";
  var readTrackerText = (value, maximum, label) => {
    const text = value.trim();
    if (!text || text.length > maximum) {
      throw new HostRequestError("HOST_REJECTED", `${label} must contain 1 to ${maximum} characters.`);
    }
    return text;
  };
  var readOptionalText = (value, maximum, label) => value === void 0 ? void 0 : readTrackerText(value, maximum, label);
  var clampListOptions = (options) => {
    const clamped = {};
    const query = readOptionalText(options.query, GUEST_TRACKER_QUERY_MAX, "Query");
    if (query !== void 0)
      clamped.query = query;
    const cursor = readOptionalText(options.cursor, GUEST_TRACKER_CURSOR_MAX, "Cursor");
    if (cursor !== void 0)
      clamped.cursor = cursor;
    const state2 = readOptionalText(options.state, GUEST_TRACKER_STATE_MAX, "State filter");
    if (state2 !== void 0)
      clamped.state = state2;
    if (options.people !== void 0) {
      if (!isPeopleFilter(options.people))
        throw new HostRequestError("HOST_REJECTED", `Unknown people filter: ${String(options.people)}`);
      clamped.people = options.people;
    }
    if (options.priority !== void 0) {
      if (!isPriorityFilter(options.priority))
        throw new HostRequestError("HOST_REJECTED", `Unknown priority filter: ${String(options.priority)}`);
      clamped.priority = options.priority;
    }
    if (options.containerId === null)
      clamped.containerId = null;
    else if (options.containerId !== void 0)
      clamped.containerId = readTrackerText(options.containerId, GUEST_TRACKER_ID_MAX, "Container id");
    return clamped;
  };
  var isTrackerCategory = (value) => value === "triage" || value === "backlog" || value === "todo" || value === "in-progress" || value === "done" || value === "canceled";
  var isTrackerPriority = (value) => value === "none" || value === "urgent" || value === "high" || value === "medium" || value === "low";
  var isTrackerContainerKind = (value) => value === "project" || value === "board" || value === "sprint";
  var isText = (value, maximum) => String(value) === value && value.length >= 1 && value.length <= maximum;
  var isBoundedText2 = (value, maximum) => String(value) === value && value.length <= maximum;
  var isNullableText = (value, maximum) => value === null || value === void 0 || isBoundedText2(value, maximum);
  var isUrl = (value) => isText(value, 2048) && /^https?:\/\//i.test(value) && URL.canParse(value);
  var isTrackerPerson = (person) => Object(person) === person && !Array.isArray(person) && isNullableText(person.name, 256) && isNullableText(person.avatarUrl, 2048);
  var isTrackerState = (state2) => Object(state2) === state2 && !Array.isArray(state2) && (state2.id === null || isText(state2.id, 1024)) && isBoundedText2(state2.name, 256) && (state2.category === null || isTrackerCategory(state2.category));
  var isTrackerLabel = (label) => Object(label) === label && !Array.isArray(label) && isText(label.id, 1024) && isText(label.name, 256) && isNullableText(label.color, 32);
  var isTrackerField = (field2) => Object(field2) === field2 && !Array.isArray(field2) && isText(field2.id, 1024) && isText(field2.label, TRACKER_PROVIDER_FIELD_LABEL_MAX) && isBoundedText2(field2.value, TRACKER_PROVIDER_FIELD_VALUE_MAX);
  var isTrackerProgress = (progress) => Object(progress) === progress && !Array.isArray(progress) && Number.isInteger(progress.total) && progress.total >= 0 && Number.isInteger(progress.done) && progress.done >= 0 && (progress.more === true || progress.more === false);
  var isTrackerContainerParent = (parent) => Object(parent) === parent && !Array.isArray(parent) && isText(parent.id, 1024) && isNullableText(parent.key, 64) && isText(parent.name, 256);
  var isTrackerContainer = (container) => Object(container) === container && !Array.isArray(container) && isText(container.id, 1024) && isNullableText(container.key, 64) && isText(container.name, 256) && (container.kind === void 0 || isTrackerContainerKind(container.kind)) && (container.parent === void 0 || container.parent === null || isTrackerContainerParent(container.parent));
  var isTrackerItemSummary = (item) => Object(item) === item && !Array.isArray(item) && isText(item.provider, 256) && isText(item.id, 1024) && isText(item.identifier, 128) && isBoundedText2(item.title, 4096) && isUrl(item.url) && (item.state === null || isTrackerState(item.state)) && (item.priority === void 0 || item.priority === null || isTrackerPriority(item.priority)) && (item.labels === void 0 || Array.isArray(item.labels) && item.labels.length <= TRACKER_PROVIDER_LIST_MAX && item.labels.every(isTrackerLabel)) && (item.fields === void 0 || Array.isArray(item.fields) && item.fields.length <= TRACKER_PROVIDER_FIELDS_MAX && item.fields.every(isTrackerField)) && (item.assignee === void 0 || item.assignee === null || isTrackerPerson(item.assignee)) && (item.container === void 0 || item.container === null || isTrackerContainer(item.container)) && (item.progress === void 0 || item.progress === null || isTrackerProgress(item.progress)) && isNullableText(item.updatedAt, 64) && (item.parent === void 0 || item.parent === null || isTrackerItemSummary(item.parent));
  var isTrackerComment = (comment) => Object(comment) === comment && !Array.isArray(comment) && isText(comment.id, 1024) && isBoundedText2(comment.body, 65536) && isNullableText(comment.createdAt, 64) && (comment.author === null || isTrackerPerson(comment.author));
  var isTrackerItem = (item) => isTrackerItemSummary(item) && isNullableText(item.description, 262144) && (item.comments === void 0 || Array.isArray(item.comments) && item.comments.length <= TRACKER_PROVIDER_LIST_MAX && item.comments.every(isTrackerComment)) && (item.children === void 0 || Array.isArray(item.children) && item.children.length <= TRACKER_PROVIDER_LIST_MAX && item.children.every(isTrackerItemSummary)) && (item.childrenMore === void 0 || item.childrenMore === true || item.childrenMore === false);
  var isTrackerListResult = (result) => {
    if (Object(result) !== result || Array.isArray(result))
      return false;
    if (result.connected === false)
      return true;
    return result.connected === true && Array.isArray(result.items) && result.items.length <= TRACKER_PROVIDER_LIST_MAX && result.items.every(isTrackerItemSummary) && isNullableText(result.cursor, GUEST_TRACKER_CURSOR_MAX) && (result.hasMore === true || result.hasMore === false);
  };
  var isTrackerItemResult = (result) => {
    if (Object(result) !== result || Array.isArray(result))
      return false;
    if (result.connected === false)
      return true;
    return result.connected === true && (result.item === null || isTrackerItem(result.item));
  };
  var isTrackerFilterOptions = (result) => Object(result) === result && !Array.isArray(result) && isText(result.name, 256) && Array.isArray(result.stateFilters) && result.stateFilters.length <= GUEST_TRACKER_STATE_MAX && result.stateFilters.every((state2) => isText(state2, GUEST_TRACKER_STATE_MAX)) && (result.people === true || result.people === false) && (result.priority === true || result.priority === false);
  var isGuestTrackerResult = (value, op) => {
    if (!value || !("op" in value) || !("result" in value) || op !== void 0 && value.op !== op)
      return false;
    if (value.op === "list")
      return isTrackerListResult(value.result);
    if (value.op === "get")
      return isTrackerItemResult(value.result);
    if (value.op === "filters")
      return isTrackerFilterOptions(value.result);
    return false;
  };
  var createGuestTrackerReadClient = ({ envelope: envelope4, nextId: nextId2, send }) => {
    const call = async (payload) => {
      const answer = await send({ ...envelope4, type: "tracker", id: nextId2(), payload });
      if (!isGuestTrackerResult(answer, payload.op)) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return tracker data.");
      }
      return answer;
    };
    return {
      list: async (options = {}) => {
        const answer = await call({ op: "list", options: clampListOptions(options) });
        if (answer.op !== "list")
          throw new HostRequestError("HOST_REJECTED", "Host did not return tracker items.");
        return answer.result;
      },
      get: async (id) => {
        const answer = await call({ op: "get", id: readTrackerText(id, GUEST_TRACKER_ID_MAX, "Item id") });
        if (answer.op !== "get")
          throw new HostRequestError("HOST_REJECTED", "Host did not return the tracker item.");
        return answer.result;
      },
      filters: async () => {
        const answer = await call({ op: "filters" });
        if (answer.op !== "filters")
          throw new HostRequestError("HOST_REJECTED", "Host did not return tracker filters.");
        return answer.result;
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/host.js
  var isKeyEvent = (event) => "key" in event && "metaKey" in event && "ctrlKey" in event;
  var isSaveShortcut = (event) => (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s";
  var rejectBadPath = () => Promise.reject(new HostRequestError("BAD_PATH", 'Request path must start with "/" and stay on the declared origin.'));
  var rejectBadFilePath = () => Promise.reject(new HostRequestError("BAD_PATH", `File path must be 1 to ${GUEST_FILE_PATH_MAX} characters without NUL or backslash.`));
  var deviceStorageScope = (options) => {
    if (options === void 0)
      return void 0;
    if (Object(options) !== options || Array.isArray(options) || options.scope !== void 0 && options.scope !== "instance" && options.scope !== "device") {
      throw new HostRequestError("HOST_REJECTED", 'Storage scope must be "instance" or "device".');
    }
    return options.scope === "device" ? "device" : void 0;
  };
  var nextId = (n) => {
    n.value += 1;
    return `oc-${n.value}`;
  };
  var connectHost = (options = {}) => {
    const target = options.target ?? ("window" in globalThis ? window : null);
    if (!target) {
      throw new HostRequestError("HOST_UNAVAILABLE", "No window. connectHost runs in a browser frame.");
    }
    const acceptSource = options.acceptSource ?? ((source) => source === target.parent);
    const requestTimeoutMs = options.requestTimeoutMs ?? GUEST_REQUEST_TIMEOUT_MS;
    const trackerTimeoutMs = options.trackerTimeoutMs ?? GUEST_TRACKER_TIMEOUT_MS;
    const readyListeners = /* @__PURE__ */ new Set();
    const directoryListeners = /* @__PURE__ */ new Set();
    const sessionListeners = /* @__PURE__ */ new Set();
    const lifecycleListeners = /* @__PURE__ */ new Set();
    const connectionListeners = /* @__PURE__ */ new Set();
    const settingsListeners = /* @__PURE__ */ new Set();
    const itemListeners = /* @__PURE__ */ new Set();
    const blockListeners = /* @__PURE__ */ new Set();
    const serviceEventListeners = /* @__PURE__ */ new Set();
    const statusControlListeners = /* @__PURE__ */ new Set();
    const popoverClosedListeners = /* @__PURE__ */ new Set();
    const lateGenerateListeners = /* @__PURE__ */ new Set();
    const unclaimedLateGenerate = [];
    let resolveHandler = null;
    let actionHandler = null;
    const fileOpenListeners = /* @__PURE__ */ new Set();
    const fileSavedListeners = /* @__PURE__ */ new Set();
    let fileSnapshotHandler = null;
    let lastFile = null;
    let saveShortcutInstalled = false;
    const pending = /* @__PURE__ */ new Map();
    const workspaceListeners = /* @__PURE__ */ new Map();
    const shellsListeners = /* @__PURE__ */ new Map();
    let disposed = false;
    const ids = { value: 0 };
    let lastReady = null;
    let lastLifecycle = null;
    let popoverPointerActive = false;
    let popoverFocusActive = false;
    let popoverActivityReported = null;
    const lifecycleFromSession = (session) => {
      if (!session)
        return null;
      return {
        sessionId: session.id,
        phase: session.busy ? "started" : "completed"
      };
    };
    const post = (message) => {
      target.parent.postMessage(message, "*");
    };
    const listenForLateGenerate = () => {
      if (disposed || target.parent === target || lateGenerateListeners.size === 0 || lastReady?.features?.lateGenerateResults !== true)
        return;
      post({ channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION, type: "generate-late-listen" });
    };
    const emit = (listeners, value) => {
      for (const listener of listeners) {
        try {
          listener(value);
        } catch (error) {
          console.error(error);
        }
      }
    };
    const onMessage = (event) => {
      if (!(event instanceof MessageEvent))
        return;
      if (!acceptSource(event.source))
        return;
      const message = readHostMessage(event.data);
      if (!message)
        return;
      if (message.type === "workspace") {
        const listener = workspaceListeners.get(message.payload.subscriptionId);
        if (listener)
          emit([listener], message.payload.snapshot);
        return;
      }
      if (message.type === "shells") {
        const listener = shellsListeners.get(message.payload.subscriptionId);
        if (listener)
          emit([listener], message.payload.snapshot);
        return;
      }
      if (message.type === "knowledge" || message.type === "workflow-runs")
        return readers.push(message);
      if (message.type === "opencode-plugin-options")
        return opencodePluginOptions.push(message);
      if (message.type === "microphone-audio" || message.type === "microphone-ended") {
        microphone.handleMessage(message);
        return;
      }
      if (message.type === "ready") {
        lastReady = message.payload;
        lastLifecycle = lifecycleFromSession(message.payload.session);
        pageDirty.onReady(message.payload.features?.pageDirtyGuard === true);
        emit(readyListeners, message.payload);
        emit(directoryListeners, message.payload.directory);
        emit(sessionListeners, message.payload.session);
        if (lastLifecycle) {
          emit(lifecycleListeners, lastLifecycle);
        }
        emit(connectionListeners, message.payload.connection);
        emit(settingsListeners, message.payload.settings);
        emit(itemListeners, message.payload.item);
        if (message.payload.block)
          emit(blockListeners, message.payload.block);
        listenForLateGenerate();
        return;
      }
      if (message.type === "service-event") {
        emit(serviceEventListeners, message.payload);
        return;
      }
      if (message.type === "generate-late") {
        if (lateGenerateListeners.size === 0)
          unclaimedLateGenerate.push(message.payload);
        else
          emit(lateGenerateListeners, message.payload);
        return;
      }
      if (message.type === "directory") {
        if (lastReady) {
          lastReady = { ...lastReady, directory: message.payload.directory };
        }
        emit(directoryListeners, message.payload.directory);
        return;
      }
      if (message.type === "session") {
        if (lastReady) {
          lastReady = { ...lastReady, session: message.payload.session };
        }
        if (!message.payload.session) {
          lastLifecycle = null;
        } else if (lastLifecycle?.sessionId !== message.payload.session.id) {
          lastLifecycle = lifecycleFromSession(message.payload.session);
        }
        emit(sessionListeners, message.payload.session);
        return;
      }
      if (message.type === "session-lifecycle") {
        lastLifecycle = message.payload;
        emit(lifecycleListeners, message.payload);
        return;
      }
      if (message.type === "connection") {
        if (lastReady) {
          lastReady = { ...lastReady, connection: message.payload.connection };
        }
        emit(connectionListeners, message.payload.connection);
        return;
      }
      if (message.type === "settings") {
        if (lastReady) {
          lastReady = { ...lastReady, settings: message.payload.settings };
        }
        emit(settingsListeners, message.payload.settings);
        return;
      }
      if (message.type === "item") {
        if (lastReady) {
          lastReady = { ...lastReady, item: message.payload.item };
        }
        emit(itemListeners, message.payload.item);
        const receipt = event.ports[0];
        receipt?.postMessage(null);
        receipt?.close();
        return;
      }
      if (message.type === "status-control-event") {
        emit(statusControlListeners, message.payload);
        return;
      }
      if (message.type === "popover-closed") {
        emit(popoverClosedListeners, message.payload);
        return;
      }
      if (message.type === "action") {
        const answer = (payload) => {
          if (!disposed)
            post({
              channel: OPENCHAMBER_SDK_CHANNEL,
              v: OPENCHAMBER_SDK_API_VERSION,
              type: "action-result",
              id: message.id,
              payload
            });
        };
        const handler = actionHandler;
        if (!handler) {
          answer({ ok: false, error: "This extension does not handle background actions." });
          return;
        }
        Promise.resolve().then(() => handler(message.payload)).then(() => answer({ ok: true }), (error) => {
          const text = (error instanceof Error ? error.message : String(error)).trim();
          answer({ ok: false, error: (text || "Action failed.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
        });
        return;
      }
      if (message.type === "file-open") {
        const next = message.payload;
        if (lastFile && sameFileEditorDocument(lastFile, next))
          return;
        lastFile = next;
        emit(fileOpenListeners, message.payload);
        return;
      }
      if (message.type === "file-saved") {
        emit(fileSavedListeners, message.payload.version);
        return;
      }
      if (message.type === "file-snapshot") {
        const answer = (payload) => {
          if (!disposed)
            post({
              channel: OPENCHAMBER_SDK_CHANNEL,
              v: OPENCHAMBER_SDK_API_VERSION,
              type: "file-snapshot-result",
              id: message.id,
              payload
            });
        };
        const fail = (text) => answer({ error: (text.trim() || "Could not read the edited file.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
        const handler = fileSnapshotHandler;
        if (!handler) {
          fail("This extension does not edit files.");
          return;
        }
        Promise.resolve().then(() => handler(message.payload.purpose)).then((snapshot) => {
          if (fileEditorPayloadSize(snapshot) > GUEST_FILE_EDITOR_CONTENT_MAX) {
            fail(`The file is over ${GUEST_FILE_EDITOR_CONTENT_MAX} ${"bytes" in snapshot ? "bytes" : "characters"}.`);
            return;
          }
          if (snapshot.version.length > GUEST_FILE_EDITOR_VERSION_MAX) {
            fail(`The snapshot version is over ${GUEST_FILE_EDITOR_VERSION_MAX} characters.`);
            return;
          }
          answer({ snapshot: "bytes" in snapshot ? { bytes: snapshot.bytes, version: snapshot.version } : { content: snapshot.content, version: snapshot.version } });
        }, (error) => fail(error instanceof Error ? error.message : String(error)));
        return;
      }
      if (message.type === "resolve") {
        const answer = (payload) => {
          post({
            channel: OPENCHAMBER_SDK_CHANNEL,
            v: OPENCHAMBER_SDK_API_VERSION,
            type: "resolve-result",
            id: message.id,
            payload
          });
        };
        const handler = resolveHandler;
        if (!handler) {
          answer({ error: "This extension does not resolve commands." });
          return;
        }
        Promise.resolve().then(() => handler(message.payload)).then((item) => answer({ item: item ? clampAttachRequest(item) : null }), (error) => {
          const text = (error instanceof Error ? error.message : String(error)).trim();
          answer({ error: (text || "Command failed.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
        });
        return;
      }
      const waiter = pending.get(message.id);
      if (!waiter)
        return;
      clearTimeout(waiter.timer);
      pending.delete(message.id);
      if (message.ok) {
        waiter.resolve(message.payload);
        return;
      }
      waiter.reject(new HostRequestError(message.code, message.error));
    };
    const send = (message, timeoutMs = requestTimeoutMs) => {
      if (disposed || target.parent === target) {
        return Promise.reject(new HostRequestError("HOST_UNAVAILABLE", "No host frame. This page is not in an iframe."));
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(message.id);
          reject(new HostRequestError("HOST_TIMEOUT", "Host did not answer in time."));
        }, timeoutMs);
        pending.set(message.id, { resolve, reject, timer });
        post(message);
      });
    };
    const request = (message) => send(message).then(() => void 0);
    const envelope4 = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION };
    const notify = (message) => {
      if (!disposed && target.parent !== target)
        post(message);
    };
    const pageDirty = createPageDirtyClient({ envelope: envelope4, canPost: () => !disposed && target.parent !== target, hasReady: () => lastReady !== null, isSupported: () => lastReady?.features?.pageDirtyGuard === true, post: notify });
    const requestFileSave = () => notify({ ...envelope4, type: "file-save" });
    const microphone = createGuestMicrophoneHost({
      isEnabled: () => lastReady?.features?.microphone === true,
      envelope: envelope4,
      nextId: () => nextId(ids),
      send,
      postClose: () => {
        if (!disposed && target.parent !== target)
          post({ ...envelope4, type: "microphone-close", id: nextId(ids) });
      }
    });
    const onSaveShortcut = (event) => {
      if (!isKeyEvent(event) || !isSaveShortcut(event))
        return;
      event.preventDefault();
      requestFileSave();
    };
    const onPopoverEscape = guestPopoverEscapeHandler(() => lastReady, (id) => {
      void closePopover(id, "escape").catch(() => void 0);
    });
    const reportPopoverActivity = () => {
      const popover = lastReady?.surface === "popover" ? lastReady.popover : void 0;
      if (!popover)
        return;
      const active = popoverPointerActive || popoverFocusActive;
      if (popoverActivityReported === active)
        return;
      popoverActivityReported = active;
      void setPopoverAnchorActive(popover.id, active).catch(() => void 0);
    };
    const onPopoverPointerOver = () => {
      if (lastReady?.surface !== "popover" || popoverPointerActive)
        return;
      popoverPointerActive = true;
      reportPopoverActivity();
    };
    const onPopoverPointerOut = (event) => {
      if (lastReady?.surface !== "popover" || event.relatedTarget !== null || !popoverPointerActive)
        return;
      popoverPointerActive = false;
      reportPopoverActivity();
    };
    const onPopoverFocus = () => {
      if (lastReady?.surface !== "popover" || popoverFocusActive)
        return;
      popoverFocusActive = true;
      reportPopoverActivity();
    };
    const onPopoverBlur = () => {
      if (lastReady?.surface !== "popover" || !popoverFocusActive)
        return;
      popoverFocusActive = false;
      reportPopoverActivity();
    };
    const subscribeWorkspace = async (query, listener) => {
      if (query.kind !== "projects")
        requireIdentity(query.projectId);
      const subscriptionId = nextId(ids);
      workspaceListeners.set(subscriptionId, listener);
      try {
        await request({ ...envelope4, type: "workspace-subscribe", id: nextId(ids), payload: { subscriptionId, query } });
      } catch (error) {
        workspaceListeners.delete(subscriptionId);
        if (!disposed)
          post({ ...envelope4, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        throw error;
      }
      return () => {
        if (!workspaceListeners.delete(subscriptionId) || disposed)
          return;
        post({ ...envelope4, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      };
    };
    const subscribeShells = async (scope, listener) => {
      if (scope.kind === "session")
        requireIdentity(scope.sessionId);
      if (scope.kind === "project")
        requireIdentity(scope.projectId);
      const subscriptionId = nextId(ids);
      shellsListeners.set(subscriptionId, listener);
      try {
        await request({ ...envelope4, type: "shells-subscribe", id: nextId(ids), payload: { subscriptionId, scope } });
      } catch (error) {
        shellsListeners.delete(subscriptionId);
        if (!disposed)
          post({ ...envelope4, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        throw error;
      }
      return () => {
        if (!shellsListeners.delete(subscriptionId) || disposed)
          return;
        post({ ...envelope4, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      };
    };
    const storage = async (payload) => {
      if ("key" in payload && (payload.key.length === 0 || payload.key.length > GUEST_STORAGE_KEY_MAX)) {
        throw new HostRequestError("HOST_REJECTED", "Storage key must contain 1 to 128 characters.");
      }
      if (payload.op === "set" && !isJsonValue(payload.value)) {
        throw new HostRequestError("HOST_REJECTED", "Storage values must be JSON.");
      }
      if (payload.op === "set" && new TextEncoder().encode(JSON.stringify(payload.value)).length > GUEST_STORAGE_VALUE_BYTES) {
        throw new HostRequestError("HOST_REJECTED", "Storage value exceeds 64 KiB.");
      }
      if (payload.scope === "device" && lastReady?.features?.deviceStorage !== true) {
        throw new HostRequestError("UNSUPPORTED", "This host does not support device storage.");
      }
      const result = await send({ ...envelope4, type: "storage", id: nextId(ids), payload });
      if (!result || !("storage" in result) || result.op !== payload.op)
        throw new HostRequestError("HOST_REJECTED", "Host did not return storage data.");
      return result;
    };
    const closePopover = (id, reason) => lastReady?.features?.popovers !== true && !(lastReady?.surface === "popover" && lastReady.popover?.id === id) && guestPopoverBlockName(lastReady) !== id ? Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers.")) : request({ ...envelope4, type: "popover-close", id: nextId(ids), payload: reason ? { id, reason } : { id } });
    const setPopoverAnchorActive = (id, active) => lastReady?.features?.popovers !== true && !(lastReady?.surface === "popover" && lastReady.popover?.id === id) ? Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers.")) : request({ ...envelope4, type: "popover-anchor", id: nextId(ids), payload: { id, active } });
    const readers = guestReadCalls({ send, post, emit, nextId: () => nextId(ids), isDisposed: () => disposed });
    const opencodePluginOptions = guestOpenCodePluginOptionsCalls({ send, emit, nextId: () => nextId(ids), refuse: (code, message) => Promise.reject(new HostRequestError(code, message)), hostSupportsOptions: () => lastReady?.features?.opencodePluginOptions === true });
    target.addEventListener("message", onMessage);
    post({ ...envelope4, type: "hello" });
    target.addEventListener("keydown", onPopoverEscape, true);
    target.addEventListener("pointerover", onPopoverPointerOver);
    target.addEventListener("pointermove", onPopoverPointerOver);
    target.addEventListener("pointerout", onPopoverPointerOut);
    target.addEventListener("focus", onPopoverFocus);
    target.addEventListener("blur", onPopoverBlur);
    return {
      onAction: (handler) => {
        actionHandler = handler;
        return () => {
          if (actionHandler === handler)
            actionHandler = null;
        };
      },
      ...guestWorkspaceCalls(send, () => nextId(ids), requireIdentity, (message) => Promise.reject(new HostRequestError("HOST_REJECTED", message))),
      onProjects: (listener) => subscribeWorkspace({ kind: "projects" }, (snapshot) => {
        if (snapshot.kind === "projects")
          listener(snapshot);
      }),
      onWorktrees: (projectId, listener) => subscribeWorkspace({ kind: "worktrees", projectId }, (snapshot) => {
        if (snapshot.kind === "worktrees")
          listener(snapshot);
      }),
      onSessions: (projectId, listener) => subscribeWorkspace({ kind: "sessions", projectId }, (snapshot) => {
        if (snapshot.kind === "sessions")
          listener(snapshot);
      }),
      onRunningShells: (scope, listener) => subscribeShells(scope, listener),
      ...readers.calls,
      readShellOutput: async (shellId, options2) => {
        requireIdentity(shellId, GUEST_SHELL_ID_MAX);
        const cursor = options2?.cursor;
        if (cursor !== void 0 && (!Number.isInteger(cursor) || cursor < 0)) {
          throw new HostRequestError("HOST_REJECTED", "Shell output cursor must be a non-negative integer.");
        }
        const tailBytes = options2?.tailBytes;
        if (tailBytes !== void 0 && (!Number.isInteger(tailBytes) || tailBytes < 1 || tailBytes > GUEST_SHELL_OUTPUT_TAIL_MAX)) {
          throw new HostRequestError("HOST_REJECTED", `Shell output tailBytes must be an integer between 1 and ${GUEST_SHELL_OUTPUT_TAIL_MAX}.`);
        }
        const result = await send({ ...envelope4, type: "shell-output", id: nextId(ids), payload: { shellId, cursor, tailBytes } });
        const output = result;
        if (!output || typeof output.output !== "string" || !Number.isFinite(output.cursor)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return shell output.");
        }
        return output;
      },
      stopShell: async (shellId) => {
        requireIdentity(shellId, GUEST_SHELL_ID_MAX);
        const result = await send({ ...envelope4, type: "shell-stop", id: nextId(ids), payload: { shellId } });
        if (result?.stopped !== true)
          throw new HostRequestError("HOST_REJECTED", "Host did not stop the shell.");
        return { stopped: true };
      },
      openSession: async (sessionId, options2) => {
        requireIdentity(sessionId);
        await request({ ...envelope4, type: "open-session", id: nextId(ids), payload: { sessionId, messageId: options2?.messageId } });
      },
      storage: {
        get: async (key, options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "get", key };
          if (scope)
            payload.scope = scope;
          const result = await storage(payload);
          return result.op === "get" && result.found ? result.value : void 0;
        },
        set: async (key, value, options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "set", key, value };
          if (scope)
            payload.scope = scope;
          await storage(payload);
        },
        delete: async (key, options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "delete", key };
          if (scope)
            payload.scope = scope;
          await storage(payload);
        },
        keys: async (options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "keys" };
          if (scope)
            payload.scope = scope;
          const result = await storage(payload);
          if (result.op !== "keys")
            throw new HostRequestError("HOST_REJECTED", "Expected storage keys.");
          return result.keys;
        }
      },
      ...guestReadyCalls(readyListeners, () => lastReady),
      onDirectory: (listener) => {
        directoryListeners.add(listener);
        if (lastReady)
          listener(lastReady.directory);
        return () => {
          directoryListeners.delete(listener);
        };
      },
      onSession: (listener) => {
        sessionListeners.add(listener);
        if (lastReady)
          listener(lastReady.session);
        return () => {
          sessionListeners.delete(listener);
        };
      },
      onSessionLifecycle: (listener) => {
        lifecycleListeners.add(listener);
        if (lastLifecycle)
          listener(lastLifecycle);
        return () => {
          lifecycleListeners.delete(listener);
        };
      },
      onConnection: (listener) => {
        connectionListeners.add(listener);
        if (lastReady)
          listener(lastReady.connection);
        return () => {
          connectionListeners.delete(listener);
        };
      },
      onSettings: (listener) => {
        settingsListeners.add(listener);
        if (lastReady)
          listener(lastReady.settings);
        return () => {
          settingsListeners.delete(listener);
        };
      },
      onItem: (listener) => {
        itemListeners.add(listener);
        if (lastReady)
          listener(lastReady.item);
        return () => {
          itemListeners.delete(listener);
        };
      },
      onBlock: (listener) => {
        blockListeners.add(listener);
        if (lastReady?.block)
          listener(lastReady.block);
        return () => {
          blockListeners.delete(listener);
        };
      },
      onServiceEvent: (listener) => {
        serviceEventListeners.add(listener);
        return () => {
          serviceEventListeners.delete(listener);
        };
      },
      onStatusControl: (listener) => {
        statusControlListeners.add(listener);
        return () => {
          statusControlListeners.delete(listener);
        };
      },
      onPopoverClosed: (listener) => {
        popoverClosedListeners.add(listener);
        return () => {
          popoverClosedListeners.delete(listener);
        };
      },
      setStatusControls: (controls) => {
        if (lastReady?.features?.statusControls !== true) {
          return Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support status controls."));
        }
        if (!isGuestStatusControls(controls)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", "Status controls must have unique bounded ids and valid selected options."));
        }
        return request({ ...envelope4, type: "status-controls", id: nextId(ids), payload: { controls } });
      },
      openPopover: (payload) => {
        if (lastReady?.features?.popovers !== true) {
          return Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers."));
        }
        if (!isGuestPopoverRequest(payload)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", "Popover requests need bounded geometry and JSON data."));
        }
        return request({ ...envelope4, type: "popover-open", id: nextId(ids), payload });
      },
      closePopover,
      setPopoverAnchorActive,
      onResolve: (handler) => {
        resolveHandler = handler;
        return () => {
          if (resolveHandler === handler)
            resolveHandler = null;
        };
      },
      toast: (payload) => {
        const message = payload.message.trim();
        if (!message || message.length > GUEST_TOAST_MAX) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `Toast message must contain 1 to ${GUEST_TOAST_MAX} characters.`));
        }
        if (payload.copy && payload.copy !== true && (!payload.copy.text.length || payload.copy.text.length > GUEST_CLIPBOARD_TEXT_MAX)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `Toast copy text must contain 1 to ${GUEST_CLIPBOARD_TEXT_MAX} characters.`));
        }
        return request({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "toast",
          id: nextId(ids),
          payload: { ...payload, message }
        });
      },
      openUrl: (url) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "open-url",
        id: nextId(ids),
        payload: { url }
      }),
      ...guestNavigationCalls(request, () => nextId(ids), (message) => Promise.reject(new HostRequestError("HOST_REJECTED", message))),
      answerBlock: (text) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "block-answer",
        id: nextId(ids),
        payload: { text: text.trim().slice(0, GUEST_BLOCK_ANSWER_MAX) }
      }),
      writeClipboard: (text) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "clipboard-write",
        id: nextId(ids),
        payload: { text }
      }),
      compose: (payload) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "compose",
        id: nextId(ids),
        payload
      }),
      attach: (payload) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "attach",
        id: nextId(ids),
        payload: clampAttachRequest(payload)
      }),
      startSession: async (payload) => {
        if (payload.projectId !== void 0)
          requireIdentity(payload.projectId);
        const worktree = payload.worktree;
        if (worktree && worktree !== true) {
          if (worktree.kind === "existing")
            requireIdentity(worktree.directory);
          else {
            if (worktree.name !== void 0)
              requireIdentity(worktree.name, 200);
            if (worktree.baseBranch !== void 0)
              requireIdentity(worktree.baseBranch, 200);
          }
        }
        const result = await send({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "start-session",
          id: nextId(ids),
          payload: clampStartSessionRequest(payload)
        }, options.requestTimeoutMs ?? 18e4);
        if (!isStartSessionResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return a session.");
        }
        return result;
      },
      prompt: (payload) => send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "prompt",
        id: nextId(ids),
        payload: clampPromptRequest(payload)
      }).then((result) => {
        if (!isPromptResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return a prompt result.");
        }
        return result;
      }),
      ...guestSessionLinkCalls(request, () => nextId(ids), (code, message) => Promise.reject(new HostRequestError(code, message)), () => lastReady?.features?.sessionLinks === true),
      ...guestModelPickerCalls(send, () => nextId(ids), (code, message) => Promise.reject(new HostRequestError(code, message)), () => lastReady?.features?.modelPicker === true),
      ...guestNotifyCalls(send, () => nextId(ids), (code, message) => Promise.reject(new HostRequestError(code, message)), () => lastReady?.features?.notify === true),
      ...guestStatusSummaryCalls(request, () => nextId(ids), (code, message) => Promise.reject(new HostRequestError(code, message)), () => lastReady?.features?.statusSummary === true ? lastReady.statusScope : void 0),
      ...opencodePluginOptions.calls,
      close: () => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "close",
        id: nextId(ids)
      }),
      oauthStart: () => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "oauth-start",
        id: nextId(ids)
      }),
      oauthDisconnect: () => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "oauth-disconnect",
        id: nextId(ids)
      }),
      request: (payload) => (isGuestRequestPath(payload.path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "request",
        id: nextId(ids),
        payload
      }) : rejectBadPath()).then((result) => {
        if (!isGuestRequestResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host request result was empty.");
        }
        return result;
      }),
      serviceRequest: guestServiceRequestCall(send, () => nextId(ids), (code, message) => Promise.reject(new HostRequestError(code, message)), rejectBadPath, () => lastReady?.features?.serviceBytes === true),
      serviceStatus: () => send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "service-status",
        id: nextId(ids)
      }).then((result) => {
        if (!isServiceStatusResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return service status.");
        }
        return result;
      }),
      tracker: createGuestTrackerReadClient({
        envelope: envelope4,
        nextId: () => nextId(ids),
        send: (message) => send(message, trackerTimeoutMs)
      }),
      readFile: (path) => (isGuestFilePath(path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-read",
        id: nextId(ids),
        payload: { path }
      }) : rejectBadFilePath()).then((result) => {
        if (!isFileReadResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return file content.");
        }
        return result;
      }),
      writeFile: (path, content) => {
        if (!isGuestFilePath(path)) {
          return rejectBadFilePath();
        }
        if (content.length > GUEST_FILE_CONTENT_MAX) {
          return Promise.reject(new HostRequestError("FILE_TOO_LARGE", `Content is over ${GUEST_FILE_CONTENT_MAX} characters.`));
        }
        return send({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "file-write",
          id: nextId(ids),
          payload: { path, content }
        }).then((result) => {
          if (!isFileWriteResult(result)) {
            throw new HostRequestError("HOST_REJECTED", "Host did not confirm the write.");
          }
          return result;
        });
      },
      listDir: (path) => (isGuestFilePath(path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-list",
        id: nextId(ids),
        payload: { path }
      }) : rejectBadFilePath()).then((result) => {
        if (!isFileListResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return directory entries.");
        }
        return result;
      }),
      stat: (path) => (isGuestFilePath(path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-stat",
        id: nextId(ids),
        payload: { path }
      }) : rejectBadFilePath()).then((result) => {
        if (!isFileStatResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return file status.");
        }
        return result;
      }),
      generate: (input) => {
        const prompt = input.prompt.trim();
        const system = input.system?.trim();
        if (prompt.length === 0 || prompt.length > GUEST_GENERATE_PROMPT_MAX) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `Prompt must be 1 to ${GUEST_GENERATE_PROMPT_MAX} characters.`));
        }
        if (system !== void 0 && (system.length === 0 || system.length > GUEST_GENERATE_SYSTEM_MAX)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `System prompt must be 1 to ${GUEST_GENERATE_SYSTEM_MAX} characters.`));
        }
        const maxOutputTokens = input.maxOutputTokens === void 0 ? void 0 : Math.min(GUEST_GENERATE_OUTPUT_TOKENS_MAX, Math.max(1, Math.floor(input.maxOutputTokens)));
        if (maxOutputTokens !== void 0 && !Number.isFinite(maxOutputTokens)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", "maxOutputTokens must be a number."));
        }
        const payload = { prompt };
        if (system !== void 0)
          payload.system = system;
        if (maxOutputTokens !== void 0)
          payload.maxOutputTokens = maxOutputTokens;
        return send({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "generate",
          id: nextId(ids),
          payload
        }, options.requestTimeoutMs ?? GUEST_GENERATE_TIMEOUT_MS).then((result) => {
          if (!isGenerateResult(result)) {
            throw new HostRequestError("HOST_REJECTED", "Host did not return generated text.");
          }
          return result;
        });
      },
      onLateGenerateResult: (listener) => {
        lateGenerateListeners.add(listener);
        for (const result of unclaimedLateGenerate.splice(0))
          emit([listener], result);
        listenForLateGenerate();
        return () => {
          lateGenerateListeners.delete(listener);
        };
      },
      openMicrophone: microphone.open,
      setBadge: (count) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "badge",
        id: nextId(ids),
        payload: { count: clampBadgeCount(count) }
      }),
      setHeight: (height) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "resize",
        id: nextId(ids),
        payload: { height: clampFrameHeight(height) }
      }),
      onFileOpen: (listener) => {
        fileOpenListeners.add(listener);
        if (!saveShortcutInstalled) {
          saveShortcutInstalled = true;
          target.addEventListener("keydown", onSaveShortcut, true);
        }
        if (lastFile)
          listener(lastFile);
        return () => {
          fileOpenListeners.delete(listener);
        };
      },
      onFileSnapshot: (handler) => {
        fileSnapshotHandler = handler;
        return () => {
          if (fileSnapshotHandler === handler)
            fileSnapshotHandler = null;
        };
      },
      onFileSaved: (listener) => {
        fileSavedListeners.add(listener);
        return () => {
          fileSavedListeners.delete(listener);
        };
      },
      reportFileChange: (change) => notify({ ...envelope4, type: "file-change", payload: { dirty: change.dirty, edited: change.edited } }),
      requestFileSave,
      reportFileUnsupported: () => notify({ ...envelope4, type: "file-unsupported" }),
      reportPageDirty: pageDirty.report,
      dispose: () => {
        pageDirty.dispose();
        for (const subscriptionId of workspaceListeners.keys())
          post({ ...envelope4, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        workspaceListeners.clear();
        for (const subscriptionId of shellsListeners.keys())
          post({ ...envelope4, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        shellsListeners.clear();
        readers.dispose();
        opencodePluginOptions.dispose();
        microphone.release();
        disposed = true;
        resolveHandler = null;
        actionHandler = null;
        fileSnapshotHandler = null;
        fileOpenListeners.clear();
        fileSavedListeners.clear();
        if (saveShortcutInstalled)
          target.removeEventListener("keydown", onSaveShortcut, true);
        target.removeEventListener("message", onMessage);
        target.removeEventListener("keydown", onPopoverEscape, true);
        target.removeEventListener("pointerover", onPopoverPointerOver);
        target.removeEventListener("pointermove", onPopoverPointerOver);
        target.removeEventListener("pointerout", onPopoverPointerOut);
        target.removeEventListener("focus", onPopoverFocus);
        target.removeEventListener("blur", onPopoverBlur);
        for (const waiter of pending.values()) {
          clearTimeout(waiter.timer);
          waiter.reject(new HostRequestError("HOST_UNAVAILABLE", "Host client was disposed."));
        }
        pending.clear();
        readyListeners.clear();
        directoryListeners.clear();
        sessionListeners.clear();
        lifecycleListeners.clear();
        connectionListeners.clear();
        settingsListeners.clear();
        itemListeners.clear();
        blockListeners.clear();
        serviceEventListeners.clear();
        statusControlListeners.clear();
        popoverClosedListeners.clear();
        lateGenerateListeners.clear();
        unclaimedLateGenerate.length = 0;
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/service-providers.js
  var BROWSER_CONTROL_ACTIONS = [
    "browser.open",
    "browser.snapshot",
    "browser.click",
    "browser.type",
    "browser.select",
    "browser.scroll",
    "browser.back",
    "browser.forward",
    "browser.inspect",
    "browser.capture",
    "browser.resize",
    "browser.close"
  ];
  var BROWSER_PROVIDER_IDLE_MS = 10 * 6e4;
  var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
  var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 6e4;
  var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 6e4;
  var TRACKER_PROVIDER_IDLE_MS = 10 * 6e4;
  var QUOTA_PROVIDER_IDLE_MS = 10 * 6e4;

  // node_modules/@openchamber/sdk/dist/service-surface.js
  var SURFACE_CONTROLLERS = ["none", "agent", "user"];
  var CONTROLLERS = new Set(SURFACE_CONTROLLERS);

  // node_modules/@openchamber/sdk/dist/ui/theme.js
  var TOKEN_VARS = [
    ["--oc-bg", "background"],
    ["--oc-elevated", "elevated"],
    ["--oc-fg", "foreground"],
    ["--oc-muted", "muted"],
    ["--oc-subtle", "subtle"],
    ["--oc-border", "border"],
    ["--oc-hover", "hover"],
    ["--oc-selection", "selection"],
    ["--oc-focus", "focus"],
    ["--oc-primary", "primary"],
    ["--oc-muted-surface", "mutedSurface"],
    ["--oc-elevated-fg", "elevatedForeground"],
    ["--oc-active", "active"],
    ["--oc-selection-fg", "selectionForeground"],
    ["--oc-primary-fg", "primaryForeground"],
    ["--oc-primary-text", "primaryText"],
    ["--oc-success-text", "successText"],
    ["--oc-warning-text", "warningText"],
    ["--oc-error-text", "errorText"],
    ["--oc-info-text", "infoText"],
    ["--oc-success", "success"],
    ["--oc-warning", "warning"],
    ["--oc-error", "error"],
    ["--oc-info", "info"],
    ["--oc-font", "font"],
    ["--oc-mono", "mono"],
    ["--oc-radius", "radius"],
    ["--surface-background", "background"],
    ["--surface-elevated", "elevated"],
    ["--surface-foreground", "foreground"],
    ["--surface-muted-foreground", "muted"],
    ["--surface-subtle", "subtle"],
    ["--interactive-border", "border"],
    ["--interactive-hover", "hover"],
    ["--interactive-selection", "selection"],
    ["--interactive-focus-ring", "focus"],
    ["--primary", "primary"],
    ["--surface-muted", "mutedSurface"],
    ["--surface-elevated-foreground", "elevatedForeground"],
    ["--interactive-active", "active"],
    ["--interactive-selection-foreground", "selectionForeground"],
    ["--primary-foreground", "primaryForeground"],
    ["--primary-text", "primaryText"],
    ["--success-text", "successText"],
    ["--warning-text", "warningText"],
    ["--error-text", "errorText"],
    ["--info-text", "infoText"],
    ["--status-success", "success"],
    ["--status-warning", "warning"],
    ["--status-error", "error"],
    ["--status-info", "info"],
    ["--font-sans", "font"],
    ["--font-mono", "mono"],
    ["--radius", "radius"]
  ];
  var SYNTAX_TOKEN_VARS = [
    ["--oc-syntax-keyword", "--syntax-keyword", "syntaxKeyword"],
    ["--oc-syntax-string", "--syntax-string", "syntaxString"],
    ["--oc-syntax-number", "--syntax-number", "syntaxNumber"],
    ["--oc-syntax-function", "--syntax-function", "syntaxFunction"],
    ["--oc-syntax-type", "--syntax-type", "syntaxType"],
    ["--oc-syntax-comment", "--syntax-comment", "syntaxComment"],
    ["--oc-syntax-variable", "--syntax-variable", "syntaxVariable"],
    ["--oc-syntax-operator", "--syntax-operator", "syntaxOperator"]
  ];
  var applyHostTheme = (theme, root) => {
    root.style.colorScheme = theme.mode;
    for (const [name, key] of TOKEN_VARS) {
      root.style.setProperty(name, theme.tokens[key]);
    }
    for (const [alias, hostName, key] of SYNTAX_TOKEN_VARS) {
      const value = theme.tokens[key] ?? "";
      root.style.setProperty(alias, value);
      root.style.setProperty(hostName, value);
    }
    root.style.setProperty("font-family", theme.tokens.font);
    root.style.setProperty("font-size", theme.tokens.fontSize ?? "0.875rem");
    root.style.setProperty("line-height", "1.45");
    root.style.setProperty("color", theme.tokens.foreground);
  };
  var applyHostReady = (ctx, root) => {
    applyHostTheme(ctx.theme, root);
    if (root.dataset) {
      root.dataset.ocSurface = ctx.surface;
      root.dataset.ocTheme = ctx.theme.mode;
    }
  };

  // node_modules/@openchamber/sdk/dist/ui/style.js
  var OC_ALIAS = {
    "surface-background": "bg",
    "surface-elevated": "elevated",
    "surface-elevated-foreground": "elevated-fg",
    "surface-foreground": "fg",
    "surface-muted-foreground": "muted",
    "surface-muted": "muted-surface",
    "interactive-border": "border",
    "interactive-hover": "hover",
    "interactive-active": "active",
    "interactive-selection": "selection",
    "interactive-selection-foreground": "selection-fg",
    "primary": "primary",
    "primary-text": "primary-text",
    "success-text": "success-text",
    "warning-text": "warning-text",
    "error-text": "error-text",
    "info-text": "info-text",
    "status-success": "success",
    "status-warning": "warning",
    "status-error": "error",
    "status-info": "info",
    "font-sans": "font",
    "font-mono": "mono",
    "radius": "radius"
  };
  var v = (name, fallback) => `var(--${name}, var(--oc-${OC_ALIAS[name]}, ${fallback}))`;
  var bg = v("surface-background", "transparent");
  var elevated = v("surface-elevated", "transparent");
  var elevatedFg = v("surface-elevated-foreground", "inherit");
  var fg = v("surface-foreground", "inherit");
  var muted = v("surface-muted-foreground", "gray");
  var border = v("interactive-border", "currentColor");
  var hover = v("interactive-hover", "transparent");
  var selection = v("interactive-selection", "transparent");
  var selectionFg = v("interactive-selection-foreground", "inherit");
  var primary = v("primary", "currentColor");
  var primaryText = v("primary-text", "inherit");
  var errorText = v("error-text", "inherit");
  var font = v("font-sans", "inherit");
  var mono = v("font-mono", "monospace");
  var radius = v("radius", "9px");
  var controlRadius = `calc(${radius} - 2px)`;
  var smallRadius = `calc(${radius} - 4px)`;
  var scaledRadius = (px) => `calc(${radius} * ${px} / 9)`;
  var mixAmount = (color, amount, base = "transparent") => `color-mix(in srgb, ${color} ${amount}, ${base})`;
  var mix = (color, pct, base) => mixAmount(color, `${pct}%`, base);
  var ink = "var(--oc-sdk-ink)";
  var danger = v("status-error", "red");
  var field = (edge, width = "0.5px") => `box-shadow: inset 0 0 0 ${width} ${edge};`;
  var focusLine = `outline: 1.5px solid ${mix(fg, 60)}; outline-offset: -1.5px;`;
  var flat = "border-color: transparent; box-shadow: none;";
  var dangerInk = (when) => `color(from ${danger} xyz-d65 calc(clamp(0, (${when}) * 99999, 1) * 0.9505) clamp(0, (${when}) * 99999, 1) calc(clamp(0, (${when}) * 99999, 1) * 1.089))`;
  var THEME_VARS = `
:where(:root) { accent-color: ${fg}; caret-color: ${primary}; }
:root {
  --oc-sdk-ink: ${bg};
  --oc-sdk-danger-ink: ${bg};
  --oc-sdk-danger-away: ${danger};
  --oc-sdk-edge: ${mix(fg, 8)};
  --oc-sdk-field-bg: ${elevated};
  --oc-sdk-raised-bg: ${bg};
  --oc-sdk-raised-lift: 0 1px 2px 0 rgb(0 0 0 / 0.07);
  --oc-sdk-trigger: 6%;
  --oc-sdk-trigger-hover: 9%;
  --oc-sdk-trigger-open: 11%;
  --oc-sdk-float-surface: ${bg};
  --oc-sdk-float-fg: ${fg};
  --oc-sdk-float-muted: ${mix(fg, 25, muted)};
  --oc-sdk-float-opacity: 86%;
  --oc-sdk-float-filter: blur(22px) brightness(1.15) saturate(1.2);
  --oc-sdk-float-edge: rgb(0 0 0 / 0.09);
  --oc-sdk-float: 0 2px 6px -2px rgb(0 0 0 / 0.07), 0 16px 36px -10px rgb(0 0 0 / 0.16);
}
:root[data-oc-theme="dark"] {
  --oc-sdk-edge: ${mix(fg, 8)};
  --oc-sdk-field-bg: ${mix(bg, 50, elevated)};
  --oc-sdk-raised-bg: ${elevated};
  --oc-sdk-raised-lift: 0 1px 2px 0 rgb(0 0 0 / 0.2);
  --oc-sdk-trigger: 7%;
  --oc-sdk-trigger-hover: 10%;
  --oc-sdk-trigger-open: 12%;
  --oc-sdk-float-surface: ${elevated};
  --oc-sdk-float-fg: ${elevatedFg};
  --oc-sdk-float-muted: ${mix(elevatedFg, 25, muted)};
  --oc-sdk-float-opacity: 78%;
  --oc-sdk-float-filter: blur(26px) brightness(0.56) saturate(1.65);
  --oc-sdk-float-edge: rgb(255 255 255 / 0.07);
  --oc-sdk-float: 0 2px 6px 0 rgb(0 0 0 / 0.18), 0 18px 44px -10px rgb(0 0 0 / 0.5);
}
@supports (color: rgb(from red r g b / 1)) {
  :root { --oc-sdk-ink: rgb(from ${bg} r g b / 1); --oc-sdk-float-surface: rgb(from ${bg} r g b / 1); }
  :root[data-oc-theme="dark"] { --oc-sdk-float-surface: rgb(from ${elevated} r g b / 1); }
}
@supports (color: color(from red xyz-d65 calc(x * 1) y z)) {
  :root { --oc-sdk-danger-ink: ${dangerInk("0.179 - y")}; --oc-sdk-danger-away: ${dangerInk("y - 0.179")}; }
}`;
  var tone = (name) => {
    const color = v(`status-${name}`, "currentColor");
    return `
.oc-sdk[data-tone="${name}"], .oc-sdk [data-tone="${name}"] { --oc-sdk-tone: ${color}; --oc-sdk-tone-text: ${v(`${name}-text`, "inherit")}; }`;
  };
  var len = (px) => `calc(${px}rem / 14)`;
  var UI_SIZE_CSS = `
.oc-sdk { box-sizing: border-box; font-size: 0.875rem; line-height: 1.45; }
.oc-sdk *, .oc-sdk *::before, .oc-sdk *::after { box-sizing: border-box; }
.oc-sdk [hidden] { display: none; }
/* :where() keeps the reset at zero specificity so every primitive class below overrides it. */
:where(.oc-sdk) :where(button, input, textarea), :where(button.oc-sdk, input.oc-sdk, textarea.oc-sdk) { font: inherit; color: inherit; margin: 0; }
:where(.oc-sdk) :where(button), :where(button.oc-sdk) { cursor: pointer; background: none; border: 0; padding: 0; }
.oc-sdk button:disabled, button.oc-sdk:disabled, .oc-sdk[aria-disabled="true"], .oc-sdk [aria-disabled="true"] { opacity: .5; pointer-events: none; }

.oc-sdk-btn { position: relative; display: inline-flex; align-items: center; justify-content: center; gap: ${len(8)}; height: ${len(32)}; padding: 0 ${len(12)}; border: 1px solid transparent; font-size: 0.875rem; font-weight: 500; line-height: 1; white-space: nowrap; }
.oc-sdk-btn[data-size="sm"] { gap: ${len(6)}; height: ${len(28)}; padding: 0 ${len(10)}; font-size: 0.8125rem; }
.oc-sdk-btn[data-size="xs"] { gap: ${len(4)}; height: ${len(24)}; padding: 0 ${len(8)}; font-size: 0.75rem; }
.oc-sdk-btn[data-loading="true"] { opacity: .5; pointer-events: none; }
.oc-sdk-btn .oc-sdk-spinner-ring { width: ${len(14)}; height: ${len(14)}; }
.oc-sdk-btn-state { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
.oc-sdk-btn[data-feedback] > .oc-sdk-btn-label { opacity: 0; }
.oc-sdk-announcer { position: fixed; inset: 0 auto auto 0; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.oc-sdk-field { display: flex; flex-direction: column; gap: ${len(4)}; min-width: 0; }
.oc-sdk-field-label { font-size: 0.8125rem; font-weight: 500; }
.oc-sdk-field-note { font-size: 0.75rem; }
.oc-sdk-input { display: block; width: 100%; min-width: 0; height: ${len(32)}; padding: 0 ${len(10)}; border: 0; font-size: 0.875rem; line-height: 1.45; appearance: none; }
textarea.oc-sdk-input { height: auto; padding: ${len(8)} ${len(10)}; resize: vertical; }

.oc-sdk-search { position: relative; min-width: 0; }
.oc-sdk-search .oc-sdk-input { padding-inline: ${len(34)}; }
.oc-sdk-search-icon { position: absolute; inset-inline-start: ${len(11)}; top: 50%; transform: translateY(-50%); pointer-events: none; }
.oc-sdk-search-clear { position: absolute; inset-inline-end: ${len(4)}; top: 50%; transform: translateY(-50%); display: none; align-items: center; justify-content: center; width: ${len(24)}; height: ${len(24)}; }
.oc-sdk-search[data-active="true"] .oc-sdk-search-clear { display: inline-flex; }

.oc-sdk-select { position: relative; display: flex; flex-direction: column; gap: ${len(4)}; min-width: 0; }
.oc-sdk-trigger { display: inline-flex; align-items: center; gap: ${len(6)}; align-self: flex-start; width: auto; max-width: 100%; min-width: 0; height: ${len(28)}; padding: 0 ${len(10)}; border: 1px solid transparent; font-size: 0.8125rem; text-align: start; }
.oc-sdk-trigger-value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-trigger-chevron { flex: 0 0 auto; }
.oc-sdk-popup { position: fixed; z-index: 50; display: flex; flex-direction: column; min-width: ${len(160)}; max-width: calc(100vw - ${len(16)}); max-height: min(${len(320)}, calc(100vh - ${len(16)})); overflow: auto; padding: ${len(4)}; border: 1px solid transparent; }
.oc-sdk-popup-search { flex: 0 0 auto; padding: ${len(2)} ${len(2)} ${len(4)}; }
.oc-sdk-popup-search .oc-sdk-input { height: ${len(28)}; font-size: 0.8125rem; }
.oc-sdk-option { display: flex; align-items: center; gap: ${len(8)}; width: 100%; min-height: ${len(28)}; padding: ${len(4)} ${len(8)}; font-size: 0.8125rem; text-align: start; }
.oc-sdk-option-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-option-hint { flex: 0 0 auto; font-size: 0.75rem; }
.oc-sdk-option-check { flex: 0 0 auto; display: inline-flex; width: ${len(14)}; visibility: hidden; }
.oc-sdk-option[aria-selected="true"] > .oc-sdk-option-check { visibility: visible; }
.oc-sdk-popup-empty { padding: ${len(8)}; font-size: 0.8125rem; }

.oc-sdk-check { display: inline-flex; align-items: flex-start; gap: ${len(8)}; width: 100%; text-align: start; }
.oc-sdk-check-box { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; width: ${len(14)}; height: ${len(14)}; margin-top: ${len(3)}; border: 1px solid transparent; }
.oc-sdk-check-box > svg { display: none; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-box > svg { display: block; }
.oc-sdk-check-thumb { flex: 0 0 auto; position: relative; width: ${len(28)}; height: ${len(16)}; margin-top: ${len(2)}; --oc-sdk-thumb-travel: ${len(12)}; }
.oc-sdk-check-thumb:dir(rtl) { --oc-sdk-thumb-travel: ${len(-12)}; }
.oc-sdk-check-thumb::after { content: ""; position: absolute; top: ${len(2)}; inset-inline-start: ${len(2)}; width: ${len(12)}; height: ${len(12)}; }
.oc-sdk-check-text { display: flex; flex-direction: column; min-width: 0; }
.oc-sdk-check-label { font-size: 0.875rem; }
.oc-sdk-check-desc { font-size: 0.75rem; }

.oc-sdk-tabs { position: relative; display: inline-flex; gap: ${len(2)}; padding: ${len(2)}; max-width: 100%; overflow: auto; }
.oc-sdk-tab { display: inline-flex; align-items: center; gap: ${len(6)}; height: ${len(28)}; padding: 0 ${len(10)}; border: 1px solid transparent; font-size: 0.8125rem; font-weight: 500; white-space: nowrap; }
.oc-sdk-tabs[data-track="true"] > .oc-sdk-tab { position: relative; height: ${len(24)}; }
.oc-sdk-tabs-indicator { position: absolute; top: 0; left: 0; border: 1px solid transparent; pointer-events: none; }
.oc-sdk-tab-count { font-size: 0.75rem; font-variant-numeric: tabular-nums; }

.oc-sdk-badge { display: inline-flex; align-items: center; padding: ${len(1)} ${len(6)}; font-size: ${len(11)}; font-weight: 500; line-height: ${len(16)}; white-space: nowrap; }

.oc-sdk-list { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.oc-sdk-row { display: flex; align-items: center; gap: ${len(8)}; width: 100%; min-height: ${len(28)}; padding: ${len(4)} ${len(8)}; text-align: start; }
.oc-sdk-row-lead { flex: 0 0 auto; width: ${len(64)}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; }
.oc-sdk-row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.oc-sdk-row-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-row-sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; }
.oc-sdk-row-meta { flex: 0 0 auto; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.oc-sdk-list-empty { padding: ${len(16)} ${len(8)}; text-align: center; font-size: 0.8125rem; }

.oc-sdk-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${len(4)}; padding: ${len(40)} ${len(16)}; text-align: center; }
.oc-sdk-empty-title { margin: 0; font-size: 0.8125rem; font-weight: 600; }
.oc-sdk-empty-body { margin: 0; max-width: 32rem; font-size: 0.8125rem; }
.oc-sdk-empty-action { margin-top: ${len(12)}; }

@keyframes oc-sdk-spin { to { transform: rotate(360deg); } }
.oc-sdk-spinner { display: inline-flex; align-items: center; gap: ${len(8)}; font-size: 0.8125rem; }
.oc-sdk-spinner-ring { width: ${len(16)}; height: ${len(16)}; border: 2px solid transparent; animation: oc-sdk-spin .8s linear infinite; }
.oc-sdk-spinner[data-size="sm"] .oc-sdk-spinner-ring { width: ${len(12)}; height: ${len(12)}; }

.oc-sdk-banner { display: flex; align-items: flex-start; gap: ${len(10)}; padding: ${len(10)} ${len(12)}; border: 1px solid transparent; }
.oc-sdk-banner-icon { flex: 0 0 auto; margin-top: ${len(1.5)}; }
.oc-sdk-banner-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: ${len(2)}; }
.oc-sdk-banner-title { font-size: 0.8125rem; font-weight: 500; }
.oc-sdk-banner-body { font-size: 0.8125rem; }
.oc-sdk-banner-action { flex: 0 0 auto; }

.oc-sdk-separator { display: flex; align-items: center; gap: ${len(8)}; width: 100%; margin: ${len(8)} 0; font-size: 0.75rem; }
.oc-sdk-separator::before, .oc-sdk-separator::after { content: ""; flex: 1 1 auto; height: 1px; }
.oc-sdk-separator[data-labeled="false"]::after { display: none; }
.oc-sdk-popup > .oc-sdk-separator { width: auto; margin: ${len(2)} ${len(-4)}; }

.oc-sdk-progress { display: flex; flex-direction: column; gap: ${len(4)}; min-width: 0; }
.oc-sdk-progress-label { display: flex; justify-content: space-between; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.oc-sdk-progress-track { height: ${len(6)}; overflow: hidden; }
.oc-sdk-progress-fill { height: 100%; transform-origin: left; transition: transform 200ms ease-out; }
.oc-sdk-progress-fill:dir(rtl) { transform-origin: right; }
.oc-sdk-progress-value { display: inline-flex; align-items: center; gap: ${len(2)}; }
.oc-sdk-progress[data-done="true"] .oc-sdk-progress-value { font-weight: 600; }

.oc-sdk-menu { position: relative; display: inline-flex; }

.oc-sdk-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.oc-sdk-text img { display: block; max-width: 100%; margin: ${len(8)} 0; }

/* Under a finger the controls reach the app's touch sizes: rows and options 44px like its sheets, every other
   control at least 36px. Inputs keep 16px text, below which iOS zooms the page on focus. */
@media (pointer: coarse) {
  .oc-sdk-btn, .oc-sdk-input { height: ${len(40)}; }
  .oc-sdk-btn[data-size="sm"], .oc-sdk-btn[data-size="xs"], .oc-sdk-trigger, .oc-sdk-tab, .oc-sdk-tabs[data-track="true"] > .oc-sdk-tab, .oc-sdk-popup-search .oc-sdk-input { height: ${len(36)}; }
  .oc-sdk-input, .oc-sdk-popup-search .oc-sdk-input { font-size: max(16px, 0.875rem); }
  .oc-sdk-search-clear { width: ${len(36)}; height: ${len(36)}; inset-inline-end: 0; }
  .oc-sdk-row, .oc-sdk-option { min-height: ${len(44)}; }
  .oc-sdk-check { min-height: ${len(36)}; padding: ${len(8)} 0; }
  .oc-sdk-check-thumb { width: ${len(36)}; height: ${len(20)}; margin-top: 0; --oc-sdk-thumb-travel: ${len(16)}; }
  .oc-sdk-check-thumb:dir(rtl) { --oc-sdk-thumb-travel: ${len(-16)}; }
  .oc-sdk-check-thumb::after { width: ${len(16)}; height: ${len(16)}; }
}
`;
  var GUEST_UI_LOOK_CSS = `${THEME_VARS}
.oc-sdk { color: ${fg}; font-family: ${font}; }
.oc-sdk :focus-visible, .oc-sdk:focus-visible { outline: none; }
.oc-sdk :where(button, a[href], [role="button"], [role="tab"], [role="option"]):focus-visible, button.oc-sdk:focus-visible { background-image: none; ${focusLine} }
.oc-sdk-mono { font-family: ${mono}; }
.oc-sdk-muted { color: ${muted}; }
${tone("success")}${tone("warning")}${tone("error")}${tone("info")}
.oc-sdk[data-tone="primary"], .oc-sdk [data-tone="primary"] { --oc-sdk-tone: ${primary}; --oc-sdk-tone-text: ${primaryText}; }

.oc-sdk-btn { border-radius: ${controlRadius}; transition: background 150ms ease-out, color 150ms ease-out; }
.oc-sdk-btn[data-size="xs"] { border-radius: ${smallRadius}; }
.oc-sdk-btn[data-variant="default"] { color: ${ink}; background: ${fg}; ${flat} }
.oc-sdk-btn[data-variant="default"]:hover { background: ${mix(fg, 90, ink)}; }
.oc-sdk-btn[data-variant="default"]:active { background: ${mix(fg, 83, ink)}; }
.oc-sdk-btn[data-variant="secondary"], .oc-sdk-btn[data-variant="outline"] { background: ${mix(fg, 7)}; color: ${fg}; ${flat} }
.oc-sdk-btn[data-variant="outline"] { border-top-color: ${mix(fg, 4)}; }
.oc-sdk-btn[data-variant="secondary"]:hover, .oc-sdk-btn[data-variant="outline"]:hover { background: ${mix(fg, 11)}; }
.oc-sdk-btn[data-variant="secondary"]:active, .oc-sdk-btn[data-variant="outline"]:active, .oc-sdk-btn[data-variant="secondary"][aria-expanded="true"], .oc-sdk-btn[data-variant="outline"][aria-expanded="true"] { background: ${mix(fg, 15)}; }
.oc-sdk-btn[data-variant="ghost"] { background: transparent; color: ${muted}; }
.oc-sdk-btn[data-variant="ghost"]:hover, .oc-sdk-btn[data-variant="ghost"]:active, .oc-sdk-btn[data-variant="ghost"]:focus-visible, .oc-sdk-btn[data-variant="ghost"][aria-expanded="true"] { background: transparent; color: ${fg}; }
.oc-sdk-btn[data-variant="destructive"] { background: transparent; color: ${errorText}; ${flat} }
.oc-sdk-btn[data-variant="destructive"]:hover { background: transparent; color: ${mix(errorText, 78, fg)}; }
.oc-sdk-btn[data-variant="destructive"]:active { background: transparent; color: ${mix(errorText, 65, fg)}; }
.oc-sdk-btn[data-variant="destructive-confirm"] { color: var(--oc-sdk-danger-ink); background: ${danger}; ${flat} }
.oc-sdk-btn[data-variant="destructive-confirm"]:hover { background: ${mix(danger, 90, "var(--oc-sdk-danger-away)")}; }
.oc-sdk-btn[data-variant="destructive-confirm"]:active { background: ${mix(danger, 80, "var(--oc-sdk-danger-away)")}; }
.oc-sdk-btn[data-variant="default"]:focus-visible, .oc-sdk-btn[data-variant="destructive-confirm"]:focus-visible { outline-offset: 1.5px; }

.oc-sdk-field-note { color: ${muted}; }
.oc-sdk-field[data-invalid="true"] .oc-sdk-field-note { color: ${errorText}; }
.oc-sdk-input { border-radius: ${controlRadius}; background: var(--oc-sdk-field-bg); color: ${elevatedFg}; caret-color: ${primary}; ${field(mix(fg, 16))} }
.oc-sdk-input::placeholder { color: ${muted}; }
.oc-sdk-input:hover:not(:focus) { background-image: none; }
.oc-sdk-input:focus, .oc-sdk-input:focus-visible { ${field(mix(fg, 45), "1px")} }
.oc-sdk-field[data-invalid="true"] .oc-sdk-input, .oc-sdk-field[data-invalid="true"] .oc-sdk-input:focus { ${field(danger, "1px")} }
.oc-sdk-input[data-mono="true"] { font-family: ${mono}; }

.oc-sdk-search-icon, .oc-sdk-search[data-active="true"] .oc-sdk-search-icon { color: ${muted}; }
.oc-sdk-search-clear { border-radius: ${smallRadius}; color: ${muted}; transition: color 150ms ease-out; }
.oc-sdk-search-clear:hover { background: transparent; color: ${fg}; }

.oc-sdk-trigger { border-radius: ${controlRadius}; background: ${mixAmount(fg, "var(--oc-sdk-trigger)")}; color: ${fg}; ${flat} transition: background 150ms ease-out; }
.oc-sdk-trigger:hover { background: ${mixAmount(fg, "var(--oc-sdk-trigger-hover)")}; }
.oc-sdk-trigger[aria-expanded="true"] { background: ${mixAmount(fg, "var(--oc-sdk-trigger-open)")}; }
.oc-sdk-trigger-value[data-empty="true"] { color: ${muted}; }
.oc-sdk-trigger-chevron { color: ${muted}; }
.oc-sdk-popup { --surface-foreground: var(--oc-sdk-float-fg); --surface-muted-foreground: var(--oc-sdk-float-muted); border-color: var(--oc-sdk-float-edge); border-radius: ${scaledRadius(12)}; background: ${mixAmount("var(--oc-sdk-float-surface)", "var(--oc-sdk-float-opacity)")}; -webkit-backdrop-filter: var(--oc-sdk-float-filter); backdrop-filter: var(--oc-sdk-float-filter); color: var(--oc-sdk-float-fg); box-shadow: var(--oc-sdk-float); }
.oc-sdk-option { border-radius: ${controlRadius}; }
.oc-sdk-option[data-active="true"], .oc-sdk-option[data-destructive="true"][data-active="true"] { background: ${hover}; }
/* A selected option shows a check mark in the text colour, like the app's own pickers. Options without the mark come
   from bundles built before it existed and keep the selection fill as their only sign of the choice. */
.oc-sdk-option[aria-selected="true"]:not([data-mark]) { background: ${selection}; color: ${selectionFg}; }
.oc-sdk-option-check { color: ${fg}; }
.oc-sdk-option[data-destructive="true"] { color: ${errorText}; }
.oc-sdk-option-hint { color: ${muted}; }
.oc-sdk-popup-empty { color: ${muted}; }

.oc-sdk-check-box { border-color: ${mix(fg, 40, border)}; border-radius: ${scaledRadius(4)}; color: ${ink}; transition: background 150ms ease-out, border-color 150ms ease-out; }
.oc-sdk-check:hover .oc-sdk-check-box { border-color: ${mix(fg, 65, border)}; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-box { background: ${fg}; border-color: transparent; }
.oc-sdk-check-thumb { border-radius: 9999px; background: ${mix(fg, 16)}; transition: background 150ms ease-out; }
.oc-sdk-check:hover .oc-sdk-check-thumb { background: ${mix(fg, 22)}; }
.oc-sdk-check-thumb::after { border-radius: 9999px; background: ${muted}; transition: transform 160ms ease-out, background 150ms ease-out; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-thumb { background: ${fg}; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-thumb::after { background: ${ink}; transform: translateX(var(--oc-sdk-thumb-travel, 16px)); }
button.oc-sdk-check:focus-visible { box-shadow: none; outline: none; }
.oc-sdk-check:focus-visible .oc-sdk-check-box, .oc-sdk-check:focus-visible .oc-sdk-check-thumb { background-image: none; outline: 1.5px solid ${mix(fg, 60)}; outline-offset: 1.5px; }
.oc-sdk-check-desc { color: ${muted}; }

.oc-sdk-tabs { border-radius: ${radius}; }
.oc-sdk-tabs[data-track="true"] { background: ${mix(fg, 4)}; box-shadow: none; }
.oc-sdk-tab { border-radius: ${controlRadius}; color: ${muted}; transition: color 150ms ease-out; }
.oc-sdk-tab:hover { color: ${fg}; }
.oc-sdk-tab[aria-selected="true"] { color: ${selectionFg}; background: ${selection}; border-color: transparent; }
.oc-sdk-tabs[data-track="true"] .oc-sdk-tab[aria-selected="true"] { color: ${fg}; background: var(--oc-sdk-raised-bg); border-color: var(--oc-sdk-edge); box-shadow: var(--oc-sdk-raised-lift); }
.oc-sdk-tabs-indicator { border-radius: ${controlRadius}; background: var(--oc-sdk-raised-bg); border-color: var(--oc-sdk-edge); box-shadow: var(--oc-sdk-raised-lift); transition: transform 160ms ease-out, width 160ms ease-out; }
.oc-sdk-tabs[data-track="true"] > .oc-sdk-tabs-indicator:not([hidden]) ~ .oc-sdk-tab[aria-selected="true"] { background: transparent; ${flat} }
.oc-sdk-tab-count { color: ${muted}; }

/* The app's neutral badge: a step of the text colour, the same in every theme. */
.oc-sdk-badge { border-radius: 9999px; background: ${mix(fg, 6)}; color: ${muted}; }
.oc-sdk-badge[data-tone] { color: var(--oc-sdk-tone-text, var(--oc-sdk-tone)); background: ${mix("var(--oc-sdk-tone)", 15)}; }

.oc-sdk-row { border-radius: ${controlRadius}; transition: background 120ms ease-out; }
.oc-sdk-row:hover, .oc-sdk-row[data-active="true"] { background: ${hover}; }
.oc-sdk-row[aria-selected="true"] { background: ${selection}; color: ${selectionFg}; }
.oc-sdk-list { border-radius: ${controlRadius}; }
.oc-sdk-list:focus-visible:not(:has(> [data-active="true"])), .oc-sdk-list:focus-visible > .oc-sdk-row[data-active="true"] { ${focusLine} }
.oc-sdk-row-lead { font-family: ${mono}; color: ${muted}; }
.oc-sdk-row-sub { color: ${muted}; }
.oc-sdk-row-meta { color: ${muted}; }
.oc-sdk-row[aria-selected="true"] .oc-sdk-row-lead, .oc-sdk-row[aria-selected="true"] .oc-sdk-row-sub, .oc-sdk-row[aria-selected="true"] .oc-sdk-row-meta { color: inherit; opacity: .75; }
.oc-sdk-list-empty { color: ${muted}; }

.oc-sdk-empty-body { color: ${muted}; }

.oc-sdk-spinner { color: ${muted}; }
.oc-sdk-spinner-ring { border-color: ${mix("currentColor", 24)}; border-top-color: currentColor; border-radius: 9999px; }

.oc-sdk-banner { border-color: transparent; border-radius: ${radius}; background: ${mix("var(--oc-sdk-tone)", 8)}; }
.oc-sdk-banner-icon { color: var(--oc-sdk-tone); }
.oc-sdk-banner-title { color: var(--oc-sdk-tone-text, var(--oc-sdk-tone)); }
.oc-sdk-banner-icon ~ .oc-sdk-banner-text > .oc-sdk-banner-title { color: ${fg}; }
.oc-sdk-banner-body { color: ${muted}; }

.oc-sdk-separator { color: ${muted}; }
.oc-sdk-separator::before, .oc-sdk-separator::after { background: ${mix(border, 40)}; }

.oc-sdk-progress-label { color: ${muted}; }
/* The app's progress: a groove a step of the text colour, green once done. Older bundles mark done only through aria-valuenow. */
.oc-sdk-progress-track { border-radius: 9999px; background: ${mix(fg, 6)}; }
.oc-sdk-progress-fill { border-radius: 9999px; background: var(--oc-sdk-tone, ${primary}); }
.oc-sdk-progress-track[aria-valuenow="100"] > .oc-sdk-progress-fill:not([data-tone]) { background: ${v("status-success", "currentColor")}; }
.oc-sdk-progress[data-done="true"] .oc-sdk-progress-value { color: ${v("success-text", "inherit")}; }

.oc-sdk-text a { color: ${primaryText}; text-decoration: underline; text-underline-offset: 2px; }
.oc-sdk-text img { border-radius: ${controlRadius}; border: 1px solid ${mix(border, 60)}; }

@supports not ((-webkit-backdrop-filter: blur(1px)) or (backdrop-filter: blur(1px))) {
  .oc-sdk-popup { background: var(--oc-sdk-float-surface); }
}
@media (prefers-reduced-transparency: reduce) {
  .oc-sdk-popup { background: var(--oc-sdk-float-surface); -webkit-backdrop-filter: none; backdrop-filter: none; }
}
@keyframes oc-sdk-breathe { 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) {
  .oc-sdk, .oc-sdk *, .oc-sdk *::after { transition: none !important; }
  .oc-sdk-spinner-ring { animation: oc-sdk-breathe 1.6s ease-in-out infinite; }
}
@media (forced-colors: active) {
  .oc-sdk :where(button, a[href], [role="button"], [role="tab"], [role="option"]):focus-visible, button.oc-sdk:focus-visible, .oc-sdk-check:focus-visible .oc-sdk-check-box, .oc-sdk-check:focus-visible .oc-sdk-check-thumb { outline: 2px solid Highlight; }
  button.oc-sdk-check:focus-visible { outline: none; }
  .oc-sdk-popup { background: Canvas; -webkit-backdrop-filter: none; backdrop-filter: none; }
  .oc-sdk-input { outline: 1px solid CanvasText; outline-offset: -1px; }
  .oc-sdk-input:focus, .oc-sdk-input:focus-visible { outline: 2px solid Highlight; }
  .oc-sdk-option[data-active="true"], .oc-sdk-row[aria-selected="true"], .oc-sdk-list:focus-visible > .oc-sdk-row[data-active="true"] { outline: 1px solid Highlight; outline-offset: -1px; }
  .oc-sdk-tabs .oc-sdk-tab[aria-selected="true"], .oc-sdk-tabs[data-track="true"] > .oc-sdk-tabs-indicator:not([hidden]) ~ .oc-sdk-tab[aria-selected="true"] { border-color: Highlight; }
  .oc-sdk-spinner-ring { border-top-color: Highlight; }
  .oc-sdk-check-thumb { outline: 1px solid ButtonText; outline-offset: -1px; }
  .oc-sdk-check-thumb::after { forced-color-adjust: none; background: ButtonText; }
  .oc-sdk-check[aria-checked="true"] :is(.oc-sdk-check-box, .oc-sdk-check-thumb) { forced-color-adjust: none; background: Highlight; border-color: Highlight; color: HighlightText; }
  .oc-sdk-check[aria-checked="true"] .oc-sdk-check-thumb::after { background: HighlightText; }
  .oc-sdk-progress-track { outline: 1px solid CanvasText; }
  .oc-sdk-progress-fill { forced-color-adjust: none; background: Highlight; }
}
`;
  var UI_CSS = `
${GUEST_SCROLLBAR_CSS}
${UI_SIZE_CSS}
${GUEST_UI_LOOK_CSS}`;

  // node_modules/@openchamber/sdk/dist/ui/dom.js
  var STYLE_ID = "oc-sdk-ui-style";
  var clearNode = (node) => {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  };
  var ensureStyle = (css) => {
    const existing = document.getElementById(STYLE_ID);
    if (existing instanceof HTMLStyleElement) {
      if (existing.textContent !== css) {
        existing.textContent = css;
      }
      return;
    }
    installGuestScrollbarActivity(document);
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  };
  var el = (tag, className) => {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    return node;
  };
  var button = (className) => {
    const node = el("button", className);
    node.type = "button";
    return node;
  };
  var setText = (node, text) => {
    const next = text ?? "";
    if (node.textContent !== next) {
      node.textContent = next;
    }
  };
  var setAttr = (node, name, value) => {
    if (value === void 0 || value === null || value === "") {
      node.removeAttribute(name);
    } else if (node.getAttribute(name) !== value) {
      node.setAttribute(name, value);
    }
  };
  var ANNOUNCER_ID = "oc-sdk-announcer";
  var announce = (message) => {
    let region = document.getElementById(ANNOUNCER_ID);
    if (!region) {
      region = el("div", "oc-sdk-announcer");
      region.id = ANNOUNCER_ID;
      region.setAttribute("role", "status");
      document.body.append(region);
    }
    const live = region;
    live.textContent = "";
    setTimeout(() => {
      live.textContent = message;
    }, 50);
  };
  var onOutsideClick = (node, handler) => {
    const listener = (event) => {
      if (event.target instanceof Node && node.contains(event.target)) {
        return;
      }
      handler();
    };
    document.addEventListener("pointerdown", listener, true);
    return () => {
      document.removeEventListener("pointerdown", listener, true);
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/icons.js
  var SVG_NS = "http://www.w3.org/2000/svg";
  var ICON_PATH = {
    search: "M18.031 16.617l4.283 4.282-1.415 1.415-4.282-4.283A8.96 8.96 0 0 1 11 20c-4.968 0-9-4.032-9-9s4.032-9 9-9 9 4.032 9 9a8.96 8.96 0 0 1-1.969 5.617zm-2.006-.742A6.977 6.977 0 0 0 18 11c0-3.868-3.133-7-7-7-3.868 0-7 3.132-7 7 0 3.867 3.132 7 7 7a6.977 6.977 0 0 0 4.875-1.975l.15-.15z",
    chevron: "M12 13.172l4.95-4.95 1.414 1.414L12 16 5.636 9.636 7.05 8.222z",
    check: "M10 15.172l9.192-9.193 1.415 1.414L10 18l-6.364-6.364 1.414-1.414z",
    close: "M12 10.586l4.95-4.95 1.414 1.414-4.95 4.95 4.95 4.95-1.414 1.414-4.95-4.95-4.95 4.95-1.414-1.414 4.95-4.95-4.95-4.95L7.05 5.636z",
    info: "M12 22C6.47715 22 2 17.5228 2 12C2 6.47715 6.47715 2 12 2C17.5228 2 22 6.47715 22 12C22 17.5228 17.5228 22 12 22ZM12 20C16.4183 20 20 16.4183 20 12C20 7.58172 16.4183 4 12 4C7.58172 4 4 7.58172 4 12C4 16.4183 7.58172 20 12 20ZM11 7H13V9H11V7ZM11 11H13V17H11V11Z",
    success: "M4 12C4 7.58172 7.58172 4 12 4C16.4183 4 20 7.58172 20 12C20 16.4183 16.4183 20 12 20C7.58172 20 4 16.4183 4 12ZM12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2ZM17.4571 9.45711L16.0429 8.04289L11 13.0858L8.20711 10.2929L6.79289 11.7071L11 15.9142L17.4571 9.45711Z",
    warning: "M12.8659 3.00017L22.3922 19.5002C22.6684 19.9785 22.5045 20.5901 22.0262 20.8662C21.8742 20.954 21.7017 21.0002 21.5262 21.0002H2.47363C1.92135 21.0002 1.47363 20.5525 1.47363 20.0002C1.47363 19.8246 1.51984 19.6522 1.60761 19.5002L11.1339 3.00017C11.41 2.52187 12.0216 2.358 12.4999 2.63414C12.6519 2.72191 12.7782 2.84815 12.8659 3.00017ZM4.20568 19.0002H19.7941L11.9999 5.50017L4.20568 19.0002ZM10.9999 16.0002H12.9999V18.0002H10.9999V16.0002ZM10.9999 9.00017H12.9999V14.0002H10.9999V9.00017Z",
    error: "M12 22C6.47715 22 2 17.5228 2 12C2 6.47715 6.47715 2 12 2C17.5228 2 22 6.47715 22 12C22 17.5228 17.5228 22 12 22ZM12 20C16.4183 20 20 16.4183 20 12C20 7.58172 16.4183 4 12 4C7.58172 4 4 7.58172 4 12C4 16.4183 7.58172 20 12 20ZM11 15H13V17H11V15ZM11 7H13V13H11V7Z"
  };
  var icon = (name, size, className) => {
    const node = document.createElementNS(SVG_NS, "svg");
    node.setAttribute("viewBox", "0 0 24 24");
    node.setAttribute("width", String(size));
    node.setAttribute("height", String(size));
    node.style.width = len(size);
    node.style.height = len(size);
    node.setAttribute("aria-hidden", "true");
    node.setAttribute("fill", "currentColor");
    if (className) {
      node.setAttribute("class", className);
    }
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", ICON_PATH[name]);
    node.append(path);
    return node;
  };

  // node_modules/@openchamber/sdk/dist/ui/button.js
  var ring = () => el("span", "oc-sdk-spinner-ring");
  var mountButton = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const node = button("oc-sdk oc-sdk-btn");
    const label = el("span", "oc-sdk-btn-label");
    const state2 = el("span", "oc-sdk-btn-state");
    state2.setAttribute("aria-hidden", "true");
    let announced = null;
    node.append(label);
    root.append(node);
    const paint = () => {
      node.dataset.variant = props.variant ?? "default";
      node.dataset.size = props.size ?? "default";
      node.disabled = Boolean(props.disabled) || Boolean(props.loading);
      node.dataset.loading = props.loading ? "true" : "false";
      node.setAttribute("aria-busy", props.loading ? "true" : "false");
      const success = props.loading ? null : props.success || null;
      const feedback = props.loading ? "loading" : success ? "success" : null;
      if (feedback !== (node.dataset.feedback ?? null)) {
        setAttr(node, "data-feedback", feedback);
        if (feedback) {
          state2.replaceChildren(feedback === "loading" ? ring() : icon("check", 16));
          node.append(state2);
        } else {
          state2.remove();
        }
      }
      if (success && success !== announced)
        announce(success);
      announced = success;
      setText(label, props.label);
    };
    const onClick = () => {
      if (props.disabled || props.loading) {
        return;
      }
      props.onClick();
    };
    node.addEventListener("click", onClick);
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        node.removeEventListener("click", onClick);
        node.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/field.js
  var mountTextField = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const field2 = el("label", "oc-sdk oc-sdk-field");
    const caption = el("span", "oc-sdk-field-label");
    const input = props.multiline ? el("textarea", "oc-sdk-input") : el("input", "oc-sdk-input");
    const note = el("span", "oc-sdk-field-note");
    field2.append(caption, input, note);
    root.append(field2);
    const paint = () => {
      setText(caption, props.label);
      caption.hidden = !props.label;
      if (input instanceof HTMLInputElement) {
        input.type = props.password ? "password" : "text";
      } else {
        input.rows = props.rows ?? 3;
      }
      if (input.value !== props.value) {
        input.value = props.value;
      }
      input.disabled = Boolean(props.disabled);
      setAttr(input, "placeholder", props.placeholder);
      input.dataset.mono = props.mono ? "true" : "false";
      const invalid = Boolean(props.error);
      field2.dataset.invalid = invalid ? "true" : "false";
      input.setAttribute("aria-invalid", invalid ? "true" : "false");
      const text = props.error || props.helper || "";
      setText(note, text);
      note.hidden = text === "";
    };
    const onInput = () => {
      props.onChange(input.value);
    };
    input.addEventListener("input", onInput);
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        input.removeEventListener("input", onInput);
        field2.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/search.js
  var mountSearchField = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const wrap = el("div", "oc-sdk oc-sdk-search");
    const input = el("input", "oc-sdk-input");
    input.type = "text";
    input.spellcheck = false;
    input.autocomplete = "off";
    input.setAttribute("role", "searchbox");
    const clear = button("oc-sdk-search-clear");
    clear.append(icon("close", 14));
    clear.tabIndex = -1;
    wrap.append(icon("search", 16, "oc-sdk-search-icon"), input, clear);
    root.append(wrap);
    const paint = () => {
      const placeholder = props.placeholder ?? "Search";
      setAttr(input, "placeholder", placeholder);
      input.setAttribute("aria-label", props.label ?? placeholder);
      clear.setAttribute("aria-label", "Clear search");
      if (input.value !== props.value) {
        input.value = props.value;
      }
      wrap.dataset.active = props.value.trim() === "" ? "false" : "true";
    };
    const clearValue = () => {
      if (props.value !== "") {
        props.onChange("");
      }
      input.focus();
    };
    const onInput = () => {
      props.onChange(input.value);
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape" && input.value !== "") {
        event.preventDefault();
        clearValue();
      }
    };
    input.addEventListener("input", onInput);
    input.addEventListener("keydown", onKeyDown);
    clear.addEventListener("click", clearValue);
    paint();
    if (props.autofocus) {
      input.focus();
    }
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        input.removeEventListener("input", onInput);
        input.removeEventListener("keydown", onKeyDown);
        clear.removeEventListener("click", clearValue);
        wrap.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/navigation.js
  var navigationKey = (event, axis = "vertical") => {
    const [next, previous] = axis === "vertical" ? ["ArrowDown", "ArrowUp"] : ["ArrowRight", "ArrowLeft"];
    if (event.key === next || event.ctrlKey && event.key.toLowerCase() === "n")
      return "next";
    if (event.key === previous || event.ctrlKey && event.key.toLowerCase() === "p")
      return "previous";
    if (event.key === "Home")
      return "first";
    if (event.key === "End")
      return "last";
    return null;
  };
  var moveListSelection = (items, currentId, key) => {
    const enabled = items.filter((item) => !item.disabled);
    if (enabled.length === 0) {
      return null;
    }
    const first = enabled[0];
    const last = enabled[enabled.length - 1];
    if (key === "first" || !first || !last) {
      return first?.id ?? null;
    }
    if (key === "last") {
      return last.id;
    }
    const index = enabled.findIndex((item) => item.id === currentId);
    if (index === -1) {
      return key === "next" ? first.id : last.id;
    }
    const target = enabled[Math.min(enabled.length - 1, Math.max(0, index + (key === "next" ? 1 : -1)))];
    return target?.id ?? null;
  };

  // node_modules/@openchamber/sdk/dist/ui/option.js
  var optionId = (uid, id) => `${uid}-${id ?? ""}`;
  var createOption = (uid, role, spec, on) => {
    const node = button("oc-sdk-option");
    node.id = optionId(uid, spec.id);
    node.setAttribute("role", role);
    node.tabIndex = -1;
    node.disabled = Boolean(spec.disabled);
    if (role === "option") {
      node.setAttribute("aria-selected", spec.selected ? "true" : "false");
    }
    node.dataset.destructive = spec.destructive ? "true" : "false";
    const label = el("span", "oc-sdk-option-label");
    label.textContent = spec.label;
    node.append(label);
    if (spec.hint) {
      const hint = el("span", "oc-sdk-option-hint");
      hint.textContent = spec.hint;
      node.append(hint);
    }
    if (role === "option") {
      node.dataset.mark = "check";
      const check = el("span", "oc-sdk-option-check");
      check.append(icon("check", 14));
      node.append(check);
    }
    node.addEventListener("pointerenter", on.hover);
    node.addEventListener("click", on.pick);
    return node;
  };
  var highlightOption = (container, focusOwner, uid, id) => {
    const target = optionId(uid, id);
    for (const child of Array.from(container.children)) {
      if (child instanceof HTMLElement && child.classList.contains("oc-sdk-option")) {
        child.dataset.active = child.id === target ? "true" : "false";
      }
    }
    setAttr(focusOwner, "aria-activedescendant", id ? target : null);
    container.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  };

  // node_modules/@openchamber/sdk/dist/ui/popup.js
  var placePopup = (popup, trigger) => {
    const rect = trigger.getBoundingClientRect();
    popup.style.minWidth = `${Math.round(rect.width)}px`;
    popup.style.left = `${Math.round(rect.left)}px`;
    popup.style.top = `${Math.round(rect.bottom + 4)}px`;
    const height = popup.offsetHeight;
    const roomBelow = window.innerHeight - rect.bottom - 8;
    if (height > roomBelow && rect.top - 8 > roomBelow) {
      popup.style.top = `${Math.max(8, Math.round(rect.top - 4 - height))}px`;
    }
    const overflow = rect.left + popup.offsetWidth - window.innerWidth + 8;
    if (overflow > 0) {
      popup.style.left = `${Math.max(8, Math.round(rect.left - overflow))}px`;
    }
  };
  var openPopup = (host2, trigger, popup, close) => {
    host2.append(popup);
    placePopup(popup, trigger);
    const stopOutside = onOutsideClick(host2, close);
    const onResize = () => {
      close();
    };
    const onScroll = (event) => {
      if (event.target instanceof Node && popup.contains(event.target)) {
        return;
      }
      close();
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      stopOutside();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
      popup.remove();
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/select.js
  var filterSelectOptions = (options, query) => {
    const needle = query.trim().toLowerCase();
    if (!needle) {
      return [...options];
    }
    return options.filter((option) => option.label.toLowerCase().includes(needle) || option.id.toLowerCase().includes(needle));
  };
  var selectCount = 0;
  var mountSelect = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const uid = `oc-sdk-select-${selectCount += 1}`;
    const wrap = el("div", "oc-sdk oc-sdk-select");
    const caption = el("span", "oc-sdk-field-label");
    caption.id = `${uid}-label`;
    const trigger = button("oc-sdk-trigger");
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-labelledby", caption.id);
    const value = el("span", "oc-sdk-trigger-value");
    trigger.append(value, icon("chevron", 14, "oc-sdk-trigger-chevron"));
    wrap.append(caption, trigger);
    root.append(wrap);
    let query = "";
    let activeId = null;
    let closePopup = null;
    const popup = el("div", "oc-sdk oc-sdk-popup");
    const searchSlot = el("div", "oc-sdk-popup-search");
    const search = el("input", "oc-sdk-input");
    search.type = "text";
    search.autocomplete = "off";
    searchSlot.append(search);
    const listbox = el("div");
    listbox.setAttribute("role", "listbox");
    listbox.tabIndex = -1;
    popup.append(listbox);
    const visible = () => filterSelectOptions(props.options, props.searchable ? query : "");
    const focusOwner = () => props.searchable ? search : listbox;
    const setActive = (id) => {
      activeId = id;
      highlightOption(listbox, focusOwner(), uid, id);
    };
    const paintOptions = () => {
      clearNode(listbox);
      const options = visible();
      if (options.length === 0) {
        const empty = el("div", "oc-sdk-popup-empty");
        empty.textContent = "No matches";
        listbox.append(empty);
      }
      for (const option of options) {
        listbox.append(createOption(uid, "option", { ...option, selected: option.id === props.value }, {
          hover: () => setActive(option.id),
          pick: () => pick(option.id)
        }));
      }
      setActive(options.some((option) => option.id === activeId) ? activeId : options[0]?.id ?? null);
    };
    const close = () => {
      const dispose = closePopup;
      closePopup = null;
      dispose?.();
      query = "";
      search.value = "";
      trigger.setAttribute("aria-expanded", "false");
    };
    const open = () => {
      if (closePopup || props.disabled) {
        return;
      }
      activeId = props.value;
      search.placeholder = props.searchPlaceholder ?? "Search";
      if (props.searchable)
        popup.prepend(searchSlot);
      else
        searchSlot.remove();
      paintOptions();
      closePopup = openPopup(wrap, trigger, popup, close);
      trigger.setAttribute("aria-expanded", "true");
      focusOwner().focus();
    };
    const pick = (id) => {
      close();
      trigger.focus();
      if (id !== props.value)
        props.onChange(id);
    };
    const onTriggerClick = () => {
      if (closePopup)
        close();
      else
        open();
    };
    const onTriggerKey = (event) => {
      if (!closePopup && navigationKey(event)) {
        event.preventDefault();
        open();
      }
    };
    const onPopupKey = (event) => {
      const step = navigationKey(event);
      if (step) {
        event.preventDefault();
        setActive(moveListSelection(visible(), activeId, step));
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (activeId)
          pick(activeId);
      } else if (event.key === "Escape") {
        event.preventDefault();
        close();
        trigger.focus();
      } else if (props.searchable && event.target !== search && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
        search.focus();
      }
    };
    const onSearchInput = () => {
      query = search.value;
      paintOptions();
    };
    const onFocusOut = (event) => {
      if (closePopup && !(event.relatedTarget instanceof Node && wrap.contains(event.relatedTarget)))
        close();
    };
    const paint = () => {
      setText(caption, props.label);
      caption.hidden = !props.label;
      const current = props.options.find((option) => option.id === props.value);
      setText(value, current?.label ?? props.placeholder ?? "Select");
      value.dataset.empty = current ? "false" : "true";
      trigger.disabled = Boolean(props.disabled);
      if (closePopup)
        paintOptions();
    };
    trigger.addEventListener("click", onTriggerClick);
    trigger.addEventListener("keydown", onTriggerKey);
    popup.addEventListener("keydown", onPopupKey);
    search.addEventListener("input", onSearchInput);
    wrap.addEventListener("focusout", onFocusOut);
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        close();
        trigger.removeEventListener("click", onTriggerClick);
        trigger.removeEventListener("keydown", onTriggerKey);
        popup.removeEventListener("keydown", onPopupKey);
        search.removeEventListener("input", onSearchInput);
        wrap.removeEventListener("focusout", onFocusOut);
        wrap.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/tabs.js
  var mountTabs = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const track = el("div", "oc-sdk oc-sdk-tabs");
    track.setAttribute("role", "tablist");
    root.append(track);
    const indicator = el("span", "oc-sdk-tabs-indicator");
    indicator.setAttribute("aria-hidden", "true");
    indicator.hidden = true;
    let tabs = [];
    const placeIndicator = () => {
      const active = tabs.find((tab) => tab.id === props.activeId)?.node;
      if (!props.trackBackground || !active?.offsetWidth) {
        indicator.hidden = true;
        return;
      }
      const { offsetWidth, offsetHeight, offsetLeft, offsetTop } = active;
      indicator.style.width = `${offsetWidth}px`;
      indicator.style.height = `${offsetHeight}px`;
      indicator.style.transform = `translate(${offsetLeft}px, ${offsetTop}px)`;
      indicator.hidden = false;
    };
    const resize = "ResizeObserver" in globalThis ? new ResizeObserver(placeIndicator) : null;
    const createTab = (id) => {
      const node = button("oc-sdk-tab");
      node.setAttribute("role", "tab");
      node.dataset.id = id;
      const label = el("span");
      const count = el("span", "oc-sdk-tab-count");
      node.append(label);
      node.addEventListener("click", () => {
        if (id !== props.activeId)
          props.onChange(id);
      });
      return { id, node, label, count };
    };
    const paint = () => {
      track.dataset.track = props.trackBackground ? "true" : "false";
      if (tabs.length !== props.items.length || tabs.some((tab, index) => tab.id !== props.items[index]?.id)) {
        resize?.disconnect();
        tabs = props.items.map((item) => createTab(item.id));
        track.replaceChildren(indicator, ...tabs.map((tab) => tab.node));
        for (const tab of tabs)
          resize?.observe(tab.node);
      }
      props.items.forEach((item, index) => {
        const tab = tabs[index];
        if (!tab)
          return;
        const active = item.id === props.activeId;
        tab.node.setAttribute("aria-selected", active ? "true" : "false");
        tab.node.tabIndex = active ? 0 : -1;
        setText(tab.label, item.label);
        if (item.count === void 0) {
          tab.count.remove();
        } else {
          setText(tab.count, String(item.count));
          if (!tab.count.parentNode)
            tab.node.append(tab.count);
        }
      });
      placeIndicator();
    };
    const onKeyDown = (event) => {
      const step = navigationKey(event, "horizontal");
      if (!step) {
        return;
      }
      const next = moveListSelection(props.items, props.activeId, step);
      if (next && next !== props.activeId) {
        event.preventDefault();
        props.onChange(next);
        const tab = track.querySelector(`[data-id="${CSS.escape(next)}"]`);
        if (tab instanceof HTMLElement)
          tab.focus();
      }
    };
    track.addEventListener("keydown", onKeyDown);
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        resize?.disconnect();
        track.removeEventListener("keydown", onKeyDown);
        track.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/badge.js
  var applyTone = (node, tone2) => {
    setAttr(node, "data-tone", tone2 && tone2 !== "neutral" ? tone2 : null);
  };
  var mountBadge = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const node = el("span", "oc-sdk oc-sdk-badge");
    root.append(node);
    const paint = () => {
      setText(node, props.label);
      applyTone(node, props.tone);
    };
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        node.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/list.js
  var listCount = 0;
  var mountList = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const uid = `oc-sdk-list-${listCount += 1}`;
    const list = el("div", "oc-sdk oc-sdk-list");
    list.setAttribute("role", "listbox");
    list.tabIndex = 0;
    root.append(list);
    let activeId = null;
    const rowId = (id) => `${uid}-${id}`;
    const setActive = (id) => {
      activeId = id;
      for (const row of Array.from(list.children)) {
        if (row instanceof HTMLElement) {
          row.dataset.active = row.id === rowId(id ?? "") ? "true" : "false";
        }
      }
      setAttr(list, "aria-activedescendant", id ? rowId(id) : null);
      list.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
    };
    const span = (className, text) => {
      const node = el("span", className);
      node.textContent = text;
      return node;
    };
    const paint = () => {
      clearNode(list);
      setAttr(list, "aria-label", props.ariaLabel);
      if (props.items.length === 0) {
        list.append(span("oc-sdk-list-empty", props.emptyText ?? "Nothing here"));
        setActive(null);
        return;
      }
      for (const item of props.items) {
        const row = button("oc-sdk-row");
        row.id = rowId(item.id);
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", item.id === props.selectedId ? "true" : "false");
        row.disabled = Boolean(item.disabled);
        row.tabIndex = -1;
        if (item.leading)
          row.append(span("oc-sdk-row-lead", item.leading));
        const main = el("span", "oc-sdk-row-main");
        main.append(span("oc-sdk-row-title", item.title));
        if (item.subtitle)
          main.append(span("oc-sdk-row-sub", item.subtitle));
        row.append(main);
        if (item.badge) {
          const badge = span("oc-sdk-badge", item.badge.label);
          applyTone(badge, item.badge.tone);
          row.append(badge);
        }
        if (item.meta)
          row.append(span("oc-sdk-row-meta", item.meta));
        row.addEventListener("click", () => props.onSelect(item.id));
        list.append(row);
      }
      const canBeActive = (id) => props.items.some((item) => item.id === id && !item.disabled);
      const next = [activeId, props.selectedId ?? null].find(canBeActive);
      setActive(next ?? null);
    };
    const onKeyDown = (event) => {
      const step = navigationKey(event);
      if (step) {
        event.preventDefault();
        setActive(moveListSelection(props.items, activeId, step));
        return;
      }
      if ((event.key === "Enter" || event.key === " ") && activeId) {
        event.preventDefault();
        props.onSelect(activeId);
      }
    };
    list.addEventListener("keydown", onKeyDown);
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        list.removeEventListener("keydown", onKeyDown);
        list.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/empty.js
  var mountEmpty = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const shell = el("div", "oc-sdk oc-sdk-empty");
    const title = el("h2", "oc-sdk-empty-title");
    const body = el("p", "oc-sdk-empty-body");
    const slot = el("div", "oc-sdk-empty-action");
    shell.append(title, body, slot);
    root.append(shell);
    let action = null;
    const paint = () => {
      setText(title, props.title);
      setText(body, props.body);
      body.hidden = !props.body;
      slot.hidden = !props.action;
      if (!props.action) {
        action?.dispose();
        action = null;
        return;
      }
      const next = { label: props.action.label, onClick: props.action.onClick };
      if (action) {
        action.update(next);
      } else {
        action = mountButton(slot, { ...next, variant: "outline", size: "sm" });
      }
    };
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        action?.dispose();
        action = null;
        shell.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/spinner.js
  var mountSpinner = (root, initial = {}) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const node = el("span", "oc-sdk oc-sdk-spinner");
    node.setAttribute("role", "status");
    const ring2 = el("span", "oc-sdk-spinner-ring");
    ring2.setAttribute("aria-hidden", "true");
    const label = el("span");
    node.append(ring2, label);
    root.append(node);
    const paint = () => {
      node.dataset.size = props.size ?? "default";
      setText(label, props.label);
      label.hidden = !props.label;
      node.setAttribute("aria-label", props.label ?? "Loading");
    };
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        node.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/banner.js
  var mountBanner = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const node = el("div", "oc-sdk oc-sdk-banner");
    const text = el("div", "oc-sdk-banner-text");
    const title = el("div", "oc-sdk-banner-title");
    const body = el("div", "oc-sdk-banner-body");
    const slot = el("div", "oc-sdk-banner-action");
    text.append(title, body);
    node.append(text, slot);
    root.append(node);
    let action = null;
    let mark = null;
    const paint = () => {
      node.dataset.tone = props.tone;
      node.setAttribute("role", props.tone === "error" || props.tone === "warning" ? "alert" : "status");
      if (mark?.tone !== props.tone) {
        mark?.node.remove();
        mark = { tone: props.tone, node: icon(props.tone, 16, "oc-sdk-banner-icon") };
        node.prepend(mark.node);
      }
      setText(title, props.title);
      setText(body, props.body);
      body.hidden = !props.body;
      slot.hidden = !props.action;
      if (!props.action) {
        action?.dispose();
        action = null;
        return;
      }
      const next = { label: props.action.label, onClick: props.action.onClick };
      if (action) {
        action.update(next);
      } else {
        action = mountButton(slot, { ...next, variant: "outline", size: "xs" });
      }
    };
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        action?.dispose();
        action = null;
        node.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/separator.js
  var mountSeparator = (root, initial = {}) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const node = el("div", "oc-sdk oc-sdk-separator");
    node.setAttribute("role", "separator");
    const label = el("span");
    node.append(label);
    root.append(node);
    const paint = () => {
      setText(label, props.label);
      label.hidden = !props.label;
      node.dataset.labeled = props.label ? "true" : "false";
    };
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        node.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/menu.js
  var actions = (items) => items.filter((item) => !("separator" in item));
  var menuCount = 0;
  var mountMenu = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const uid = `oc-sdk-menu-${menuCount += 1}`;
    const wrap = el("div", "oc-sdk oc-sdk-menu");
    root.append(wrap);
    const popup = el("div", "oc-sdk oc-sdk-popup");
    popup.setAttribute("role", "menu");
    popup.tabIndex = -1;
    let closePopup = null;
    let activeId = null;
    const trigger = mountButton(wrap, {
      label: props.label,
      variant: props.variant ?? "secondary",
      size: props.size,
      onClick: () => {
        if (closePopup)
          close();
        else
          open();
      }
    });
    const triggerNode = wrap.querySelector("button");
    triggerNode?.setAttribute("aria-haspopup", "menu");
    const setActive = (id) => {
      activeId = id;
      highlightOption(popup, popup, uid, id);
    };
    const paintItems = () => {
      clearNode(popup);
      for (const item of props.items) {
        if ("separator" in item) {
          const line = el("div", "oc-sdk-separator");
          line.dataset.labeled = "false";
          popup.append(line);
          continue;
        }
        popup.append(createOption(uid, "menuitem", item, {
          hover: () => setActive(item.id),
          pick: () => pick(item.id)
        }));
      }
      setActive(actions(props.items).some((item) => item.id === activeId) ? activeId : null);
    };
    const close = () => {
      const dispose = closePopup;
      closePopup = null;
      dispose?.();
      activeId = null;
      triggerNode?.setAttribute("aria-expanded", "false");
    };
    const open = () => {
      if (closePopup || !triggerNode) {
        return;
      }
      paintItems();
      closePopup = openPopup(wrap, triggerNode, popup, close);
      triggerNode.setAttribute("aria-expanded", "true");
      popup.focus();
    };
    const pick = (id) => {
      close();
      triggerNode?.focus();
      props.onSelect(id);
    };
    const onPopupKey = (event) => {
      const step = navigationKey(event);
      if (step) {
        event.preventDefault();
        setActive(moveListSelection(actions(props.items), activeId, step));
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (activeId)
          pick(activeId);
      } else if (event.key === "Escape") {
        event.preventDefault();
        close();
        triggerNode?.focus();
      }
    };
    const onFocusOut = (event) => {
      if (closePopup && !(event.relatedTarget instanceof Node && wrap.contains(event.relatedTarget)))
        close();
    };
    popup.addEventListener("keydown", onPopupKey);
    wrap.addEventListener("focusout", onFocusOut);
    return {
      update: (next) => {
        props = { ...props, ...next };
        trigger.update({ label: props.label, variant: props.variant ?? "secondary", size: props.size });
        if (closePopup)
          paintItems();
      },
      dispose: () => {
        close();
        popup.removeEventListener("keydown", onPopupKey);
        wrap.removeEventListener("focusout", onFocusOut);
        trigger.dispose();
        wrap.remove();
      }
    };
  };

  // node_modules/@openchamber/sdk/dist/ui/text.js
  var MARKDOWN_TOKEN = /(!?)\[([^[\]]*)\]\((https?:\/\/[^()\s]+)\)/g;
  var isHttpUrl = (value) => {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  };
  var splitTextMedia = (text) => {
    const parts = [];
    let last = 0;
    for (const match of text.matchAll(MARKDOWN_TOKEN)) {
      const index = match.index ?? 0;
      if (index > last) {
        parts.push({ kind: "text", text: text.slice(last, index) });
      }
      const marker = match[1] ?? "";
      const label = (match[2] ?? "").trim();
      const href = match[3] ?? "";
      if (!isHttpUrl(href)) {
        parts.push({ kind: "text", text: match[0] });
      } else if (marker === "!") {
        parts.push({ kind: "image", src: href, alt: label });
      } else {
        parts.push({ kind: "link", href, label: label || href });
      }
      last = index + match[0].length;
    }
    if (last < text.length) {
      parts.push({ kind: "text", text: text.slice(last) });
    }
    return parts;
  };
  var mountText = (root, initial) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const node = el("div", "oc-sdk oc-sdk-text");
    root.append(node);
    const onClick = (event) => {
      if (!(event.target instanceof HTMLAnchorElement) || !props.onOpenUrl) {
        return;
      }
      event.preventDefault();
      props.onOpenUrl(event.target.href);
    };
    const paint = () => {
      clearNode(node);
      for (const part of splitTextMedia(props.text)) {
        if (part.kind === "text") {
          node.append(document.createTextNode(part.text));
        } else if (part.kind === "link") {
          const link = el("a");
          link.href = part.href;
          link.rel = "noopener noreferrer";
          link.target = "_blank";
          link.textContent = part.label;
          node.append(link);
        } else {
          const img = el("img");
          img.src = part.src;
          img.alt = part.alt;
          img.loading = "lazy";
          img.referrerPolicy = "no-referrer";
          node.append(img);
        }
      }
    };
    node.addEventListener("click", onClick);
    paint();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint();
      },
      dispose: () => {
        node.removeEventListener("click", onClick);
        node.remove();
      }
    };
  };

  // src/shared/format.ts
  var BEAD_URL_PREFIX = "beads://issue/";
  var DEFAULT_ATTACH_CONTEXT_MAX = 16e3;
  function beadUrl(id) {
    return `${BEAD_URL_PREFIX}${encodeURIComponent(id.trim())}`;
  }
  function formatPriority(priority) {
    const clamped = Math.max(0, Math.min(4, Math.trunc(priority)));
    return `P${clamped}`;
  }
  function formatStatusLabel(status) {
    switch (status) {
      case "open":
        return "Open";
      case "in_progress":
        return "In Progress";
      case "blocked":
        return "Blocked";
      case "deferred":
        return "Deferred";
      case "closed":
        return "Closed";
      default:
        return status.split(/[_-]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
    }
  }
  function formatTypeLabel(issueType) {
    if (!issueType) return "Task";
    return issueType.split(/[_-]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
  }
  function parseLabelsInput(raw) {
    const seen = /* @__PURE__ */ new Set();
    const labels = [];
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      labels.push(trimmed);
    }
    return labels;
  }
  function buildWorktreeBranchName(bead) {
    const safeId = bead.id.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    const slug = bead.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/g, "");
    const combined = slug ? `${safeId}-${slug}` : safeId;
    return (combined || "bead-work").slice(0, 60).replace(/-+$/g, "");
  }
  function formatBeadContext(bead, maxChars = DEFAULT_ATTACH_CONTEXT_MAX) {
    const sections = [];
    sections.push(`# [${bead.id}] ${bead.title}`);
    const metaParts = [
      `Status: ${formatStatusLabel(bead.status)}`,
      `Type: ${formatTypeLabel(bead.issueType)}`,
      `Priority: ${formatPriority(bead.priority)}`
    ];
    if (bead.assignee) metaParts.push(`Assignee: ${bead.assignee}`);
    if (bead.labels.length > 0) metaParts.push(`Labels: ${bead.labels.join(", ")}`);
    if (bead.parentId) metaParts.push(`Parent: ${bead.parentId}`);
    sections.push(metaParts.join(" | "));
    if (bead.description.trim()) {
      sections.push(`## Description
${bead.description.trim()}`);
    }
    if (bead.design.trim()) {
      sections.push(`## Design
${bead.design.trim()}`);
    }
    if (bead.acceptanceCriteria.trim()) {
      sections.push(`## Acceptance Criteria
${bead.acceptanceCriteria.trim()}`);
    }
    if (bead.notes.trim()) {
      sections.push(`## Notes
${bead.notes.trim()}`);
    }
    if (bead.dependencies.length > 0) {
      const depLines = bead.dependencies.map(
        (dep) => `- (${dep.dependencyType}) ${dep.id}${dep.title ? `: ${dep.title}` : ""}${dep.status ? ` [${dep.status}]` : ""}`
      );
      sections.push(`## Dependencies
${depLines.join("\n")}`);
    }
    if (bead.dependents.length > 0) {
      const depLines = bead.dependents.map(
        (dep) => `- (${dep.dependencyType}) ${dep.id}${dep.title ? `: ${dep.title}` : ""}${dep.status ? ` [${dep.status}]` : ""}`
      );
      sections.push(`## Dependents
${depLines.join("\n")}`);
    }
    const full = sections.join("\n\n");
    if (full.length <= maxChars) return full;
    const suffix = "\n\n\u2026(truncated)";
    const keep = Math.max(0, maxChars - suffix.length);
    return `${full.slice(0, keep).trimEnd()}${suffix}`;
  }

  // src/panel/api.ts
  var PanelApiError = class extends Error {
    code;
    status;
    current;
    constructor(code, message, status, current) {
      super(message);
      this.name = "PanelApiError";
      this.code = code;
      this.status = status;
      this.current = current;
    }
  };
  function mapHostError(error) {
    switch (error.code) {
      case "NO_SERVICE":
        return new PanelApiError(
          "NO_SERVICE",
          "Beads needs permission to run the local bd service. Approve it in Settings \u2192 Extensions."
        );
      case "DISABLED":
        return new PanelApiError(
          "DISABLED",
          "The Beads extension is currently paused in Settings \u2192 Extensions."
        );
      case "SERVICE_FAILED":
        return new PanelApiError(
          "SERVICE_FAILED",
          "The local Beads service failed to start. Check that OpenChamber can run Node and retry."
        );
      case "HOST_TIMEOUT":
        return new PanelApiError(
          "HOST_TIMEOUT",
          "Timed out waiting for the local bd service."
        );
      default:
        return new PanelApiError(
          "REQUEST_FAILED",
          error.message || "Failed to reach the local Beads service."
        );
    }
  }
  function parseBody(raw) {
    if (!raw.trim()) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  var BeadsPanelApi = class {
    #host;
    constructor(host2) {
      this.#host = host2;
    }
    async #request(options) {
      let response;
      try {
        response = await this.#host.serviceRequest({
          method: options.method,
          path: options.path,
          query: options.query,
          body: options.body !== void 0 ? JSON.stringify(options.body) : void 0
        });
      } catch (error) {
        if (error instanceof HostRequestError) {
          throw mapHostError(error);
        }
        throw new PanelApiError(
          "REQUEST_FAILED",
          error instanceof Error ? error.message : String(error)
        );
      }
      if (response.status >= 200 && response.status < 300) {
        const parsed = parseBody(response.body);
        if (parsed === null) {
          throw new PanelApiError(
            "BD_ERROR",
            "The local Beads service returned an invalid JSON response.",
            response.status
          );
        }
        return parsed;
      }
      const err = parseBody(response.body);
      throw new PanelApiError(
        err?.code ?? "BD_ERROR",
        err?.message || `Beads service returned HTTP ${response.status}.`,
        response.status,
        err?.current
      );
    }
    async getWorkspaceStatus(directory, refresh = false) {
      const query = { directory };
      if (refresh) query.refresh = "1";
      return this.#request({
        method: "GET",
        path: "/api/workspace",
        query
      });
    }
    async listIssues(query) {
      const params = { directory: query.directory };
      if (query.view) params.view = query.view;
      if (query.type) params.type = query.type;
      if (query.priority !== void 0) params.priority = String(query.priority);
      const data = await this.#request({
        method: "GET",
        path: "/api/issues",
        query: params
      });
      return data.issues;
    }
    async showIssue(directory, id) {
      const data = await this.#request({
        method: "GET",
        path: `/api/issues/${encodeURIComponent(id)}`,
        query: { directory }
      });
      return data.issue;
    }
    async createIssue(input) {
      const data = await this.#request({
        method: "POST",
        path: "/api/issues",
        body: input
      });
      return data.issue;
    }
    async updateIssue(id, patch) {
      const data = await this.#request({
        method: "PATCH",
        path: `/api/issues/${encodeURIComponent(id)}`,
        body: patch
      });
      return data.issue;
    }
    async closeIssue(directory, id, reason) {
      const data = await this.#request({
        method: "POST",
        path: `/api/issues/${encodeURIComponent(id)}/close`,
        body: { directory, reason }
      });
      return data.issue;
    }
    async reopenIssue(directory, id, reason) {
      const data = await this.#request({
        method: "POST",
        path: `/api/issues/${encodeURIComponent(id)}/reopen`,
        body: { directory, reason }
      });
      return data.issue;
    }
    async claimIssue(directory, id) {
      const data = await this.#request({
        method: "POST",
        path: `/api/issues/${encodeURIComponent(id)}/claim`,
        body: { directory }
      });
      return data.issue;
    }
  };

  // src/panel/state.ts
  function createInitialState() {
    return {
      directory: null,
      projectId: null,
      session: null,
      supportsSessionLinks: false,
      workspace: null,
      workspaceError: null,
      workspaceLoading: false,
      mode: "list",
      viewFilter: "open",
      typeFilter: "all",
      priorityFilter: "all",
      searchQuery: "",
      issues: [],
      issuesLoading: false,
      issuesError: null,
      selectedId: null,
      selectedBead: null,
      detailLoading: false,
      detailError: null,
      editingOriginal: null,
      draft: null,
      saving: false,
      saveError: null,
      conflictBead: null,
      sessions: []
    };
  }
  function normalizeDirPath(dir) {
    const normalized = dir.replace(/\\/g, "/").replace(/\/+$/, "");
    return /^[a-zA-Z]:/.test(normalized) ? normalized.toLowerCase() : normalized;
  }
  function pathMatchesOrIsInside(candidate, root) {
    const c = normalizeDirPath(candidate);
    const r = normalizeDirPath(root);
    if (!c || !r) return false;
    return c === r || c.startsWith(`${r}/`);
  }
  function matchProjectForDirectory(directory, projects2, worktreesByProject2) {
    if (!directory) return null;
    let best = null;
    for (const project of projects2) {
      if (pathMatchesOrIsInside(directory, project.directory)) {
        const len2 = normalizeDirPath(project.directory).length;
        if (!best || len2 > best.len) {
          best = { project, len: len2 };
        }
      }
      const worktrees = worktreesByProject2.get(project.id) ?? [];
      for (const wt of worktrees) {
        if (pathMatchesOrIsInside(directory, wt.directory)) {
          const len2 = normalizeDirPath(wt.directory).length;
          if (!best || len2 > best.len) {
            best = { project, len: len2 };
          }
        }
      }
    }
    return best?.project ?? null;
  }
  function getLinkedSessionsForBead(sessions, beadId) {
    const targetUrl = beadUrl(beadId);
    return sessions.filter((session) => {
      if (session.items.some((item) => item.id === beadId)) return true;
      if (session.links?.some((link) => link.url === targetUrl)) return true;
      return false;
    }).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  function filterIssuesLocally(issues, searchQuery) {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [...issues];
    return issues.filter((issue) => {
      if (issue.id.toLowerCase().includes(query)) return true;
      if (issue.title.toLowerCase().includes(query)) return true;
      if (issue.assignee?.toLowerCase().includes(query)) return true;
      if (issue.labels.some((label) => label.toLowerCase().includes(query))) return true;
      return false;
    });
  }
  function createEmptyDraft() {
    return {
      title: "",
      issueType: "task",
      priority: 2,
      status: "open",
      assignee: "",
      labelsInput: "",
      description: "",
      design: "",
      acceptanceCriteria: "",
      notes: ""
    };
  }
  function draftFromBead(bead) {
    return {
      title: bead.title,
      issueType: bead.issueType,
      priority: bead.priority,
      status: bead.status,
      assignee: bead.assignee ?? "",
      labelsInput: bead.labels.join(", "),
      description: bead.description,
      design: bead.design,
      acceptanceCriteria: bead.acceptanceCriteria,
      notes: bead.notes
    };
  }
  function isDraftDirty(draft, original) {
    if (!draft) return false;
    const base = original ? draftFromBead(original) : createEmptyDraft();
    return draft.title !== base.title || draft.issueType !== base.issueType || draft.priority !== base.priority || draft.status !== base.status || draft.assignee !== base.assignee || parseLabelsInput(draft.labelsInput).join("\0") !== parseLabelsInput(base.labelsInput).join("\0") || draft.description !== base.description || draft.design !== base.design || draft.acceptanceCriteria !== base.acceptanceCriteria || draft.notes !== base.notes;
  }

  // src/panel/styles.ts
  var STYLE_ID2 = "ocbd-panel-styles";
  function injectPanelStyles(doc = document) {
    if (doc.getElementById(STYLE_ID2)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID2;
    style.textContent = `
*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  height: 100%;
  background: var(--oc-bg);
  color: var(--oc-fg);
  font-family: var(--oc-font);
  overflow: hidden;
}

#app {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
}

.ocbd-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.ocbd-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--oc-border);
  flex-shrink: 0;
}

.ocbd-header-left,
.ocbd-header-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.ocbd-title {
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--oc-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-subtitle {
  font-size: 0.72rem;
  color: var(--oc-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 8px;
  border-bottom: 1px solid var(--oc-border);
  flex-shrink: 0;
}

.ocbd-tabs-wrap {
  overflow-x: auto;
  padding-bottom: 2px;
}

.ocbd-filters-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 6px;
}

.ocbd-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ocbd-list-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 6px 8px 14px;
}

.ocbd-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px 16px;
  text-align: center;
  color: var(--oc-muted);
}

.ocbd-banner-wrap {
  padding: 8px 12px 0;
  flex-shrink: 0;
}

.ocbd-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.ocbd-detail-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.35;
  color: var(--oc-fg);
  word-break: break-word;
}

.ocbd-meta-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  font-size: 0.74rem;
  color: var(--oc-muted);
}

.ocbd-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.ocbd-meta-key {
  color: var(--oc-subtle);
}

.ocbd-actions-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.ocbd-card {
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-elevated);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ocbd-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ocbd-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ocbd-section-title {
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--oc-muted);
}

.ocbd-empty-inline {
  font-size: 0.8rem;
  color: var(--oc-subtle);
  font-style: italic;
}

.ocbd-md {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.84rem;
  line-height: 1.48;
  color: var(--oc-fg);
  word-break: break-word;
}

.ocbd-md h1,
.ocbd-md h2,
.ocbd-md h3 {
  margin: 4px 0 2px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--oc-fg);
}

.ocbd-md h1 { font-size: 0.96rem; }
.ocbd-md h2 { font-size: 0.89rem; }
.ocbd-md h3 { font-size: 0.84rem; }

.ocbd-md p {
  margin: 0;
}

.ocbd-md ul,
.ocbd-md ol {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ocbd-md pre {
  margin: 2px 0;
  padding: 8px 10px;
  border-radius: var(--oc-radius);
  background: var(--oc-muted-surface);
  border: 1px solid var(--oc-border);
  font-family: var(--oc-mono);
  font-size: 0.76rem;
  line-height: 1.4;
  overflow-x: auto;
  white-space: pre;
}

.ocbd-md code {
  font-family: var(--oc-mono);
  font-size: 0.8em;
  background: var(--oc-muted-surface);
  padding: 1px 4px;
  border-radius: 3px;
}

.ocbd-md pre code {
  background: transparent;
  padding: 0;
}

.ocbd-md blockquote {
  margin: 2px 0;
  padding-left: 10px;
  border-left: 2px solid var(--oc-border);
  color: var(--oc-muted);
}

.ocbd-link-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-bg);
}

.ocbd-link-info {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ocbd-link-title {
  font-size: 0.82rem;
  font-weight: 500;
  color: var(--oc-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-link-meta {
  font-size: 0.72rem;
  color: var(--oc-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-link-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.ocbd-dep-btn {
  appearance: none;
  width: 100%;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-bg);
  color: var(--oc-fg);
  font-family: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}

.ocbd-dep-btn:hover {
  background: var(--oc-hover);
}

.ocbd-dep-btn:focus-visible {
  outline: 2px solid var(--oc-focus);
  outline-offset: 1px;
}

.ocbd-dep-id {
  font-family: var(--oc-mono);
  font-size: 0.74rem;
  color: var(--oc-primary-text);
  flex-shrink: 0;
}

.ocbd-dep-title {
  min-width: 0;
  flex: 1 1 auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-comment {
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-bg);
  padding: 8px 9px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ocbd-comment-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.72rem;
  color: var(--oc-muted);
}

.ocbd-comment-author {
  font-weight: 600;
  color: var(--oc-fg);
}

.ocbd-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ocbd-field-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}

.ocbd-editor-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  padding: 9px 12px;
  border-top: 1px solid var(--oc-border);
  background: var(--oc-bg);
  flex-shrink: 0;
}

.ocbd-label-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.7rem;
  color: var(--oc-muted);
  background: var(--oc-muted-surface);
  border: 1px solid var(--oc-border);
}

.ocbd-mono {
  font-family: var(--oc-mono);
}

.ocbd-preview-box {
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-elevated);
  padding: 9px 10px;
  min-height: 60px;
}

.ocbd-hidden {
  display: none !important;
}
`;
    doc.head.appendChild(style);
  }

  // src/panel/markdown.ts
  function renderSafeMarkdown(container, source, onOpenUrl) {
    const handles = [];
    const root = document.createElement("div");
    root.className = "ocbd-md";
    const appendTextLine = (parent, text) => {
      const handle = mountText(parent, { text, onOpenUrl });
      handles.push(handle);
    };
    const lines = source.replace(/\r\n/g, "\n").split("\n");
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (line.trimStart().startsWith("```")) {
        const codeLines = [];
        i += 1;
        while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = codeLines.join("\n");
        pre.appendChild(code);
        root.appendChild(pre);
        continue;
      }
      if (!line.trim()) {
        i += 1;
        continue;
      }
      const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const heading = document.createElement(`h${level}`);
        appendTextLine(heading, headingMatch[2].trim());
        root.appendChild(heading);
        i += 1;
        continue;
      }
      if (line.startsWith(">")) {
        const quoteLines = [];
        while (i < lines.length && lines[i].startsWith(">")) {
          quoteLines.push(lines[i].replace(/^>\s?/, ""));
          i += 1;
        }
        const bq = document.createElement("blockquote");
        appendTextLine(bq, quoteLines.join("\n"));
        root.appendChild(bq);
        continue;
      }
      if (/^\s*[-*+]\s+/.test(line)) {
        const ul = document.createElement("ul");
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          const li = document.createElement("li");
          appendTextLine(li, lines[i].replace(/^\s*[-*+]\s+/, ""));
          ul.appendChild(li);
          i += 1;
        }
        root.appendChild(ul);
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = document.createElement("ol");
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const li = document.createElement("li");
          appendTextLine(li, lines[i].replace(/^\s*\d+\.\s+/, ""));
          ol.appendChild(li);
          i += 1;
        }
        root.appendChild(ol);
        continue;
      }
      const paraLines = [line];
      i += 1;
      while (i < lines.length && lines[i].trim() !== "" && !lines[i].trimStart().startsWith("```") && !/^(#{1,3})\s+/.test(lines[i]) && !lines[i].startsWith(">") && !/^\s*[-*+]\s+/.test(lines[i]) && !/^\s*\d+\.\s+/.test(lines[i])) {
        paraLines.push(lines[i]);
        i += 1;
      }
      const p = document.createElement("p");
      appendTextLine(p, paraLines.join("\n"));
      root.appendChild(p);
    }
    container.appendChild(root);
    return () => {
      for (const handle of handles) {
        handle.dispose();
      }
      root.remove();
    };
  }

  // src/panel/views/detail-view.ts
  function statusTone(status) {
    switch (status) {
      case "in_progress":
        return "info";
      case "blocked":
        return "error";
      case "deferred":
        return "warning";
      case "closed":
        return "success";
      default:
        return "neutral";
    }
  }
  function priorityTone(priority) {
    if (priority === 0) return "error";
    if (priority === 1) return "warning";
    if (priority === 2) return "info";
    return "neutral";
  }
  function activityTone(activity) {
    switch (activity) {
      case "running":
      case "retrying":
        return "info";
      case "waiting-permission":
      case "waiting-question":
        return "warning";
      case "idle":
        return "neutral";
      default:
        return "neutral";
    }
  }
  function formatDateShort(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toLocaleString(void 0, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }
  function mountDetailView(container, state2, actions2) {
    const handles = [];
    const cleanups = [];
    const track = (h) => {
      handles.push(h);
      return h;
    };
    let transitionMode = null;
    let transitionReason = "";
    let transitionBusy = false;
    const shell = document.createElement("div");
    shell.className = "ocbd-shell";
    container.appendChild(shell);
    const header = document.createElement("div");
    header.className = "ocbd-header";
    const headerLeft = document.createElement("div");
    headerLeft.className = "ocbd-header-left";
    const headerRight = document.createElement("div");
    headerRight.className = "ocbd-header-right";
    header.append(headerLeft, headerRight);
    shell.appendChild(header);
    track(
      mountButton(headerLeft, {
        label: "Back",
        variant: "ghost",
        size: "xs",
        onClick: actions2.onBack
      })
    );
    const bead = state2.selectedBead;
    if (bead) {
      const idBtn = mountButton(headerLeft, {
        label: bead.id,
        variant: "ghost",
        size: "xs",
        onClick: async () => {
          await actions2.onCopyId(bead.id);
          idBtn.update({ success: "Copied" });
          setTimeout(() => idBtn.update({ success: null }), 1400);
        }
      });
      track(idBtn);
      track(
        mountButton(headerRight, {
          label: "Edit",
          variant: "secondary",
          size: "xs",
          onClick: () => actions2.onEdit(bead)
        })
      );
      const transitionWrap = document.createElement("div");
      transitionWrap.className = "ocbd-banner-wrap ocbd-hidden";
      const transitionHandles = [];
      const renderTransitionBox = () => {
        for (const h of transitionHandles) h.dispose();
        transitionHandles.length = 0;
        transitionWrap.replaceChildren();
        if (!transitionMode) {
          transitionWrap.classList.add("ocbd-hidden");
          return;
        }
        transitionWrap.classList.remove("ocbd-hidden");
        const card = document.createElement("div");
        card.className = "ocbd-card";
        const label = document.createElement("div");
        label.className = "ocbd-section-title";
        label.textContent = transitionMode === "close" ? "Close bead" : "Reopen bead";
        card.appendChild(label);
        const reasonField = mountTextField(card, {
          value: transitionReason,
          placeholder: "Optional reason\u2026",
          disabled: transitionBusy,
          onChange: (value) => {
            transitionReason = value;
            reasonField.update({ value });
          }
        });
        transitionHandles.push(reasonField);
        const btns = document.createElement("div");
        btns.className = "ocbd-actions-row";
        card.appendChild(btns);
        transitionHandles.push(
          mountButton(btns, {
            label: transitionMode === "close" ? "Confirm close" : "Confirm reopen",
            variant: transitionMode === "close" ? "destructive-confirm" : "default",
            size: "xs",
            loading: transitionBusy,
            onClick: async () => {
              transitionBusy = true;
              renderTransitionBox();
              try {
                if (transitionMode === "close") {
                  await actions2.onClose(bead.id, transitionReason);
                } else {
                  await actions2.onReopen(bead.id, transitionReason);
                }
                transitionMode = null;
                transitionReason = "";
              } finally {
                transitionBusy = false;
                renderTransitionBox();
              }
            }
          })
        );
        transitionHandles.push(
          mountButton(btns, {
            label: "Cancel",
            variant: "ghost",
            size: "xs",
            disabled: transitionBusy,
            onClick: () => {
              transitionMode = null;
              transitionReason = "";
              renderTransitionBox();
            }
          })
        );
        transitionWrap.appendChild(card);
      };
      cleanups.push(() => {
        for (const h of transitionHandles) h.dispose();
      });
      const menuItems = [];
      if (bead.status !== "in_progress" && bead.status !== "closed") {
        menuItems.push({ id: "claim", label: "Claim (set in progress)" });
      }
      if (bead.status !== "closed") {
        menuItems.push({ id: "close", label: "Close\u2026", destructive: true });
      } else {
        menuItems.push({ id: "reopen", label: "Reopen\u2026" });
      }
      menuItems.push({ separator: true });
      menuItems.push({ id: "refresh", label: "Refresh" });
      track(
        mountMenu(headerRight, {
          label: "More",
          variant: "ghost",
          size: "xs",
          items: menuItems,
          onSelect: async (id) => {
            if (id === "claim") {
              await actions2.onClaim(bead.id);
            } else if (id === "close") {
              transitionMode = "close";
              transitionReason = "";
              renderTransitionBox();
            } else if (id === "reopen") {
              transitionMode = "reopen";
              transitionReason = "";
              renderTransitionBox();
            } else if (id === "refresh") {
              actions2.onRefresh();
            }
          }
        })
      );
      shell.appendChild(transitionWrap);
    }
    const scroll = document.createElement("div");
    scroll.className = "ocbd-scroll";
    shell.appendChild(scroll);
    if (state2.detailLoading && !bead) {
      const center = document.createElement("div");
      center.className = "ocbd-center";
      track(mountSpinner(center, { label: "Loading bead\u2026" }));
      scroll.appendChild(center);
      return () => {
        for (const fn of cleanups) fn();
        for (const h of handles) h.dispose();
        shell.remove();
      };
    }
    if (state2.detailError && !bead) {
      track(
        mountEmpty(scroll, {
          title: "Could not load bead",
          body: state2.detailError,
          action: { label: "Retry", onClick: actions2.onRefresh }
        })
      );
      return () => {
        for (const fn of cleanups) fn();
        for (const h of handles) h.dispose();
        shell.remove();
      };
    }
    if (!bead) {
      track(
        mountEmpty(scroll, {
          title: "Bead not found",
          body: "Select a bead from the list.",
          action: { label: "Back to list", onClick: actions2.onBack }
        })
      );
      return () => {
        for (const fn of cleanups) fn();
        for (const h of handles) h.dispose();
        shell.remove();
      };
    }
    if (state2.detailError) {
      track(
        mountBanner(scroll, {
          tone: "error",
          title: "Refresh failed",
          body: state2.detailError,
          action: { label: "Retry", onClick: actions2.onRefresh }
        })
      );
    }
    const titleEl = document.createElement("h1");
    titleEl.className = "ocbd-detail-title";
    titleEl.textContent = bead.title;
    scroll.appendChild(titleEl);
    const badgesRow = document.createElement("div");
    badgesRow.className = "ocbd-badges";
    track(
      mountBadge(badgesRow, {
        label: formatStatusLabel(bead.status),
        tone: statusTone(bead.status)
      })
    );
    track(
      mountBadge(badgesRow, {
        label: formatPriority(bead.priority),
        tone: priorityTone(bead.priority)
      })
    );
    track(
      mountBadge(badgesRow, {
        label: formatTypeLabel(bead.issueType),
        tone: "neutral"
      })
    );
    for (const label of bead.labels) {
      const chip = document.createElement("span");
      chip.className = "ocbd-label-chip";
      chip.textContent = label;
      badgesRow.appendChild(chip);
    }
    scroll.appendChild(badgesRow);
    const meta = document.createElement("div");
    meta.className = "ocbd-meta-grid";
    const addMeta = (key, value) => {
      const item = document.createElement("span");
      item.className = "ocbd-meta-item";
      const k = document.createElement("span");
      k.className = "ocbd-meta-key";
      k.textContent = `${key}:`;
      const v2 = document.createElement("span");
      v2.textContent = value;
      item.append(k, v2);
      meta.appendChild(item);
    };
    if (bead.assignee) addMeta("Assignee", bead.assignee);
    if (bead.parentId) addMeta("Parent", bead.parentId);
    if (bead.createdAt) addMeta("Created", formatDateShort(bead.createdAt));
    if (bead.updatedAt) addMeta("Updated", formatDateShort(bead.updatedAt));
    if (bead.closedAt) addMeta("Closed", formatDateShort(bead.closedAt));
    if (meta.childElementCount > 0) scroll.appendChild(meta);
    if (bead.closeReason) {
      track(
        mountBanner(scroll, {
          tone: "info",
          title: "Close reason",
          body: bead.closeReason
        })
      );
    }
    const actionsRow = document.createElement("div");
    actionsRow.className = "ocbd-actions-row";
    scroll.appendChild(actionsRow);
    track(
      mountButton(actionsRow, {
        label: "Attach",
        variant: "default",
        size: "sm",
        onClick: () => void actions2.onAttach(bead)
      })
    );
    track(
      mountMenu(actionsRow, {
        label: "Start session",
        variant: "secondary",
        size: "sm",
        items: [
          { id: "current", label: "Start in current directory" },
          { id: "worktree", label: "Start in new worktree" }
        ],
        onSelect: (id) => {
          void actions2.onStartSession(bead, id === "worktree" ? "worktree" : "current");
        }
      })
    );
    const linkedSessions = getLinkedSessionsForBead(state2.sessions, bead.id);
    const currentUrl = beadUrl(bead.id);
    const activeSessionLinked = state2.session ? linkedSessions.some(
      (s) => s.id === state2.session?.id && (s.items.some((item) => item.id === bead.id) || Boolean(s.links?.some((link) => link.url === currentUrl)))
    ) : false;
    if (state2.session && !activeSessionLinked) {
      track(
        mountButton(actionsRow, {
          label: "Link to chat",
          variant: "outline",
          size: "sm",
          onClick: () => void actions2.onLinkSession(bead)
        })
      );
    }
    track(mountSeparator(scroll));
    const renderStructuredSection = (titleText, content, emptyHint) => {
      const section = document.createElement("div");
      section.className = "ocbd-section";
      const head = document.createElement("div");
      head.className = "ocbd-section-head";
      const heading = document.createElement("div");
      heading.className = "ocbd-section-title";
      heading.textContent = titleText;
      head.appendChild(heading);
      if (!content.trim()) {
        track(
          mountButton(head, {
            label: "Add",
            variant: "ghost",
            size: "xs",
            onClick: () => actions2.onEdit(bead)
          })
        );
        section.appendChild(head);
        const empty = document.createElement("div");
        empty.className = "ocbd-empty-inline";
        empty.textContent = emptyHint;
        section.appendChild(empty);
      } else {
        section.appendChild(head);
        const card = document.createElement("div");
        card.className = "ocbd-card";
        cleanups.push(renderSafeMarkdown(card, content, actions2.onOpenUrl));
        section.appendChild(card);
      }
      scroll.appendChild(section);
    };
    renderStructuredSection("Description", bead.description, "No description yet.");
    renderStructuredSection("Design", bead.design, "No design notes yet.");
    renderStructuredSection(
      "Acceptance Criteria",
      bead.acceptanceCriteria,
      "No acceptance criteria yet."
    );
    renderStructuredSection("Notes", bead.notes, "No notes yet.");
    track(mountSeparator(scroll));
    const sessionsSection = document.createElement("div");
    sessionsSection.className = "ocbd-section";
    const sessionsHead = document.createElement("div");
    sessionsHead.className = "ocbd-section-head";
    const sessionsTitle = document.createElement("div");
    sessionsTitle.className = "ocbd-section-title";
    sessionsTitle.textContent = `Linked Sessions (${linkedSessions.length})`;
    sessionsHead.appendChild(sessionsTitle);
    sessionsSection.appendChild(sessionsHead);
    if (linkedSessions.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ocbd-empty-inline";
      empty.textContent = "No OpenChamber sessions linked to this bead yet.";
      sessionsSection.appendChild(empty);
    } else {
      for (const session of linkedSessions) {
        const row = document.createElement("div");
        row.className = "ocbd-link-row";
        const info = document.createElement("div");
        info.className = "ocbd-link-info";
        const stitle = document.createElement("div");
        stitle.className = "ocbd-link-title";
        stitle.textContent = session.title || session.id;
        const smeta = document.createElement("div");
        smeta.className = "ocbd-link-meta";
        const parts = [session.activity.replace(/-/g, " ")];
        if (session.worktree?.branch) parts.push(session.worktree.branch);
        smeta.textContent = parts.join(" \xB7 ");
        info.append(stitle, smeta);
        const act = document.createElement("div");
        act.className = "ocbd-link-actions";
        track(
          mountBadge(act, {
            label: session.activity === "running" ? "Running" : session.activity === "idle" ? "Idle" : session.activity,
            tone: activityTone(session.activity)
          })
        );
        track(
          mountButton(act, {
            label: "Open",
            variant: "outline",
            size: "xs",
            onClick: () => void actions2.onOpenSession(session.id)
          })
        );
        if (state2.supportsSessionLinks) {
          track(
            mountButton(act, {
              label: "Unlink",
              variant: "ghost",
              size: "xs",
              onClick: () => void actions2.onUnlinkSession(session, bead)
            })
          );
        }
        row.append(info, act);
        sessionsSection.appendChild(row);
      }
    }
    scroll.appendChild(sessionsSection);
    if (bead.dependencies.length > 0 || bead.dependents.length > 0) {
      track(mountSeparator(scroll));
      const depSection = document.createElement("div");
      depSection.className = "ocbd-section";
      const depTitle = document.createElement("div");
      depTitle.className = "ocbd-section-title";
      depTitle.textContent = "Dependencies (read-only)";
      depSection.appendChild(depTitle);
      const addDepGroup = (headingText, deps) => {
        if (deps.length === 0) return;
        const sub = document.createElement("div");
        sub.className = "ocbd-subtitle";
        sub.textContent = headingText;
        depSection.appendChild(sub);
        for (const dep of deps) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "ocbd-dep-btn";
          const idSpan = document.createElement("span");
          idSpan.className = "ocbd-dep-id";
          idSpan.textContent = dep.id;
          const titleSpan = document.createElement("span");
          titleSpan.className = "ocbd-dep-title";
          titleSpan.textContent = dep.title || dep.dependencyType;
          btn.append(idSpan, titleSpan);
          if (dep.status) {
            track(
              mountBadge(btn, {
                label: formatStatusLabel(dep.status),
                tone: statusTone(dep.status)
              })
            );
          }
          const onClick = () => actions2.onSelectDependency(dep.id);
          btn.addEventListener("click", onClick);
          cleanups.push(() => btn.removeEventListener("click", onClick));
          depSection.appendChild(btn);
        }
      };
      addDepGroup("Depends on", bead.dependencies);
      addDepGroup("Blocks / Dependents", bead.dependents);
      scroll.appendChild(depSection);
    }
    if (bead.comments.length > 0) {
      track(mountSeparator(scroll));
      const commentsSection = document.createElement("div");
      commentsSection.className = "ocbd-section";
      const commentsTitle = document.createElement("div");
      commentsTitle.className = "ocbd-section-title";
      commentsTitle.textContent = `Comments (${bead.comments.length}, read-only)`;
      commentsSection.appendChild(commentsTitle);
      for (const comment of bead.comments) {
        const box = document.createElement("div");
        box.className = "ocbd-comment";
        const head = document.createElement("div");
        head.className = "ocbd-comment-head";
        const author = document.createElement("span");
        author.className = "ocbd-comment-author";
        author.textContent = comment.author || "Unknown";
        const time = document.createElement("span");
        time.textContent = formatDateShort(comment.createdAt);
        head.append(author, time);
        box.appendChild(head);
        cleanups.push(renderSafeMarkdown(box, comment.text, actions2.onOpenUrl));
        commentsSection.appendChild(box);
      }
      scroll.appendChild(commentsSection);
    }
    return () => {
      for (const fn of cleanups) fn();
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  // src/shared/types.ts
  var BEAD_STATUSES = [
    "open",
    "in_progress",
    "blocked",
    "deferred",
    "closed"
  ];
  var BEAD_TYPES = [
    "task",
    "feature",
    "bug",
    "epic",
    "chore",
    "decision"
  ];
  var BEAD_PRIORITIES = [0, 1, 2, 3, 4];
  var PRIORITY_LABELS = {
    0: "P0 \xB7 Critical",
    1: "P1 \xB7 High",
    2: "P2 \xB7 Medium",
    3: "P3 \xB7 Low",
    4: "P4 \xB7 Backlog"
  };

  // src/panel/views/editor-view.ts
  function mountEditorView(container, state2, actions2) {
    const handles = [];
    const previewCleanups = [];
    const track = (h) => {
      handles.push(h);
      return h;
    };
    const isEdit = state2.mode === "edit" && Boolean(state2.editingOriginal);
    const draft = state2.draft ? { ...state2.draft } : {
      title: "",
      issueType: "task",
      priority: 2,
      status: "open",
      assignee: "",
      labelsInput: "",
      description: "",
      design: "",
      acceptanceCriteria: "",
      notes: ""
    };
    let mdTab = "edit";
    let confirmDiscard = false;
    const shell = document.createElement("div");
    shell.className = "ocbd-shell";
    container.appendChild(shell);
    const header = document.createElement("div");
    header.className = "ocbd-header";
    const left = document.createElement("div");
    left.className = "ocbd-header-left";
    const heading = document.createElement("div");
    heading.className = "ocbd-title";
    heading.textContent = isEdit ? `Edit ${state2.editingOriginal.id}` : "New Bead";
    left.appendChild(heading);
    header.appendChild(left);
    shell.appendChild(header);
    const tryCancel = () => {
      if (isDraftDirty(draft, state2.editingOriginal) && !confirmDiscard) {
        confirmDiscard = true;
        renderDiscardBanner();
        return;
      }
      actions2.onCancel();
    };
    track(
      mountButton(header, {
        label: "Cancel",
        variant: "ghost",
        size: "xs",
        disabled: state2.saving,
        onClick: tryCancel
      })
    );
    const discardWrap = document.createElement("div");
    discardWrap.className = "ocbd-banner-wrap ocbd-hidden";
    shell.appendChild(discardWrap);
    const discardHandles = [];
    const renderDiscardBanner = () => {
      for (const h of discardHandles) h.dispose();
      discardHandles.length = 0;
      discardWrap.replaceChildren();
      if (!confirmDiscard) {
        discardWrap.classList.add("ocbd-hidden");
        return;
      }
      discardWrap.classList.remove("ocbd-hidden");
      const card = document.createElement("div");
      card.className = "ocbd-card";
      discardHandles.push(
        mountBanner(card, {
          tone: "warning",
          title: "Discard unsaved changes?",
          body: "Your edits have not been saved to Beads yet."
        })
      );
      const row = document.createElement("div");
      row.className = "ocbd-actions-row";
      discardHandles.push(
        mountButton(row, {
          label: "Keep editing",
          variant: "secondary",
          size: "xs",
          onClick: () => {
            confirmDiscard = false;
            renderDiscardBanner();
          }
        })
      );
      discardHandles.push(
        mountButton(row, {
          label: "Discard",
          variant: "destructive-confirm",
          size: "xs",
          onClick: actions2.onCancel
        })
      );
      card.appendChild(row);
      discardWrap.appendChild(card);
    };
    if (state2.conflictBead) {
      const conflictWrap = document.createElement("div");
      conflictWrap.className = "ocbd-banner-wrap";
      const card = document.createElement("div");
      card.className = "ocbd-card";
      track(
        mountBanner(card, {
          tone: "warning",
          title: "Updated externally",
          body: "This bead changed outside the panel while you were editing it. Reload the latest version or overwrite with your edits."
        })
      );
      const row = document.createElement("div");
      row.className = "ocbd-actions-row";
      track(
        mountButton(row, {
          label: "Reload latest",
          variant: "secondary",
          size: "xs",
          onClick: () => actions2.onReloadLatest(state2.conflictBead)
        })
      );
      track(
        mountButton(row, {
          label: "Overwrite with my edits",
          variant: "destructive",
          size: "xs",
          loading: state2.saving,
          onClick: () => void actions2.onSave({ force: true })
        })
      );
      card.appendChild(row);
      conflictWrap.appendChild(card);
      shell.appendChild(conflictWrap);
    } else if (state2.saveError) {
      const errWrap = document.createElement("div");
      errWrap.className = "ocbd-banner-wrap";
      track(
        mountBanner(errWrap, {
          tone: "error",
          title: "Save failed",
          body: state2.saveError
        })
      );
      shell.appendChild(errWrap);
    }
    const scroll = document.createElement("div");
    scroll.className = "ocbd-scroll";
    shell.appendChild(scroll);
    const form = document.createElement("div");
    form.className = "ocbd-form";
    scroll.appendChild(form);
    const emitChange = () => {
      actions2.onChangeDraft({ ...draft });
    };
    const titleField = mountTextField(form, {
      label: "Title",
      value: draft.title,
      placeholder: "Short summary of the bead",
      disabled: state2.saving,
      onChange: (value) => {
        draft.title = value;
        titleField.update({ value, error: void 0 });
        emitChange();
      }
    });
    track(titleField);
    const row1 = document.createElement("div");
    row1.className = "ocbd-field-grid";
    form.appendChild(row1);
    const typeSelect = mountSelect(row1, {
      label: "Type",
      value: draft.issueType,
      disabled: state2.saving,
      options: BEAD_TYPES.map((type) => ({ id: type, label: formatTypeLabel(type) })),
      onChange: (value) => {
        draft.issueType = value;
        typeSelect.update({ value });
        emitChange();
      }
    });
    track(typeSelect);
    const prioritySelect = mountSelect(row1, {
      label: "Priority",
      value: String(draft.priority),
      disabled: state2.saving,
      options: BEAD_PRIORITIES.map((p) => ({ id: String(p), label: PRIORITY_LABELS[p] })),
      onChange: (value) => {
        draft.priority = Number(value);
        prioritySelect.update({ value });
        emitChange();
      }
    });
    track(prioritySelect);
    if (isEdit) {
      const statusSelect = mountSelect(form, {
        label: "Status",
        value: draft.status,
        disabled: state2.saving,
        options: BEAD_STATUSES.map((s) => ({ id: s, label: formatStatusLabel(s) })),
        onChange: (value) => {
          draft.status = value;
          statusSelect.update({ value });
          emitChange();
        }
      });
      track(statusSelect);
    }
    const row2 = document.createElement("div");
    row2.className = "ocbd-field-grid";
    form.appendChild(row2);
    const assigneeField = mountTextField(row2, {
      label: "Assignee",
      value: draft.assignee,
      placeholder: "Optional",
      disabled: state2.saving,
      onChange: (value) => {
        draft.assignee = value;
        assigneeField.update({ value });
        emitChange();
      }
    });
    track(assigneeField);
    const labelsField = mountTextField(row2, {
      label: "Labels",
      value: draft.labelsInput,
      placeholder: "ui, backend",
      disabled: state2.saving,
      onChange: (value) => {
        draft.labelsInput = value;
        labelsField.update({ value });
        emitChange();
      }
    });
    track(labelsField);
    const mdTabs = mountTabs(form, {
      items: [
        { id: "edit", label: "Edit Markdown" },
        { id: "preview", label: "Preview" }
      ],
      activeId: mdTab,
      onChange: (id) => {
        mdTab = id === "preview" ? "preview" : "edit";
        mdTabs.update({ activeId: mdTab });
        syncMdVisibility();
      }
    });
    track(mdTabs);
    const editPane = document.createElement("div");
    editPane.className = "ocbd-form";
    const previewPane = document.createElement("div");
    previewPane.className = "ocbd-form ocbd-hidden";
    form.append(editPane, previewPane);
    const descField = mountTextField(editPane, {
      label: "Description",
      value: draft.description,
      placeholder: "Why this bead exists and what needs to be done\u2026",
      multiline: true,
      rows: 4,
      disabled: state2.saving,
      onChange: (value) => {
        draft.description = value;
        descField.update({ value });
        emitChange();
      }
    });
    track(descField);
    const designField = mountTextField(editPane, {
      label: "Design",
      value: draft.design,
      placeholder: "Architecture decisions, API shapes, trade-offs\u2026",
      multiline: true,
      rows: 4,
      disabled: state2.saving,
      onChange: (value) => {
        draft.design = value;
        designField.update({ value });
        emitChange();
      }
    });
    track(designField);
    const acceptanceField = mountTextField(editPane, {
      label: "Acceptance Criteria",
      value: draft.acceptanceCriteria,
      placeholder: "- Criteria verified before closing\u2026",
      multiline: true,
      rows: 3,
      disabled: state2.saving,
      onChange: (value) => {
        draft.acceptanceCriteria = value;
        acceptanceField.update({ value });
        emitChange();
      }
    });
    track(acceptanceField);
    const notesField = mountTextField(editPane, {
      label: "Notes",
      value: draft.notes,
      placeholder: "Supplementary context, links, observations\u2026",
      multiline: true,
      rows: 3,
      disabled: state2.saving,
      onChange: (value) => {
        draft.notes = value;
        notesField.update({ value });
        emitChange();
      }
    });
    track(notesField);
    const clearPreview = () => {
      while (previewCleanups.length > 0) {
        previewCleanups.pop()?.();
      }
      previewPane.replaceChildren();
    };
    const renderPreview = () => {
      clearPreview();
      const sections = [
        ["Description", draft.description],
        ["Design", draft.design],
        ["Acceptance Criteria", draft.acceptanceCriteria],
        ["Notes", draft.notes]
      ];
      for (const [labelText, value] of sections) {
        const sec = document.createElement("div");
        sec.className = "ocbd-section";
        const title = document.createElement("div");
        title.className = "ocbd-section-title";
        title.textContent = labelText;
        const box = document.createElement("div");
        box.className = "ocbd-preview-box";
        if (value.trim()) {
          previewCleanups.push(renderSafeMarkdown(box, value, actions2.onOpenUrl));
        } else {
          const empty = document.createElement("div");
          empty.className = "ocbd-empty-inline";
          empty.textContent = "Empty";
          box.appendChild(empty);
        }
        sec.append(title, box);
        previewPane.appendChild(sec);
      }
    };
    const syncMdVisibility = () => {
      if (mdTab === "preview") {
        editPane.classList.add("ocbd-hidden");
        previewPane.classList.remove("ocbd-hidden");
        renderPreview();
      } else {
        previewPane.classList.add("ocbd-hidden");
        editPane.classList.remove("ocbd-hidden");
      }
    };
    const footer = document.createElement("div");
    footer.className = "ocbd-editor-footer";
    shell.appendChild(footer);
    track(
      mountButton(footer, {
        label: "Cancel",
        variant: "outline",
        size: "sm",
        disabled: state2.saving,
        onClick: tryCancel
      })
    );
    track(
      mountButton(footer, {
        label: isEdit ? "Save changes" : "Create bead",
        variant: "default",
        size: "sm",
        loading: state2.saving,
        onClick: () => {
          if (!draft.title.trim()) {
            titleField.update({ error: "Title is required." });
            return;
          }
          void actions2.onSave();
        }
      })
    );
    return () => {
      clearPreview();
      for (const h of discardHandles) h.dispose();
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  // src/panel/views/list-view.ts
  function statusTone2(status) {
    switch (status) {
      case "in_progress":
        return "info";
      case "blocked":
        return "error";
      case "deferred":
        return "warning";
      case "closed":
        return "success";
      default:
        return "neutral";
    }
  }
  function mountListView(container, state2, actions2) {
    const handles = [];
    const track = (h) => {
      handles.push(h);
      return h;
    };
    const shell = document.createElement("div");
    shell.className = "ocbd-shell";
    container.appendChild(shell);
    const header = document.createElement("div");
    header.className = "ocbd-header";
    const headerLeft = document.createElement("div");
    headerLeft.className = "ocbd-header-left";
    const title = document.createElement("div");
    title.className = "ocbd-title";
    title.textContent = state2.workspace?.workspace?.prefix ? `Beads \xB7 ${state2.workspace.workspace.prefix}` : "Beads";
    headerLeft.appendChild(title);
    const headerRight = document.createElement("div");
    headerRight.className = "ocbd-header-right";
    header.append(headerLeft, headerRight);
    shell.appendChild(header);
    track(
      mountButton(headerRight, {
        label: "Refresh",
        variant: "ghost",
        size: "xs",
        loading: state2.workspaceLoading || state2.issuesLoading,
        onClick: actions2.onRefresh
      })
    );
    const canCreate = Boolean(state2.directory && state2.workspace?.initialized && !state2.workspaceError);
    if (canCreate) {
      track(
        mountButton(headerRight, {
          label: "New",
          variant: "default",
          size: "xs",
          onClick: actions2.onNew
        })
      );
    }
    if (!state2.directory) {
      const body = document.createElement("div");
      body.className = "ocbd-scroll";
      track(
        mountEmpty(body, {
          title: "No project open",
          body: "Open a project folder in OpenChamber to browse and manage its Beads issues."
        })
      );
      shell.appendChild(body);
      return () => {
        for (const h of handles) h.dispose();
        shell.remove();
      };
    }
    if (state2.workspaceLoading && !state2.workspace && !state2.workspaceError) {
      const center = document.createElement("div");
      center.className = "ocbd-center";
      track(mountSpinner(center, { label: "Checking Beads workspace\u2026" }));
      shell.appendChild(center);
      return () => {
        for (const h of handles) h.dispose();
        shell.remove();
      };
    }
    if (state2.workspaceError) {
      const body = document.createElement("div");
      body.className = "ocbd-scroll";
      const titleText = state2.workspaceError.code === "NO_SERVICE" ? "Approval needed" : state2.workspaceError.code === "DISABLED" ? "Extension paused" : "Beads service unavailable";
      track(
        mountEmpty(body, {
          title: titleText,
          body: state2.workspaceError.message,
          action: { label: "Retry", onClick: actions2.onRefresh }
        })
      );
      shell.appendChild(body);
      return () => {
        for (const h of handles) h.dispose();
        shell.remove();
      };
    }
    if (state2.workspace && !state2.workspace.bdAvailable) {
      const body = document.createElement("div");
      body.className = "ocbd-scroll";
      track(
        mountEmpty(body, {
          title: "bd CLI not found",
          body: state2.workspace.errorMessage ?? "Install the Beads CLI (bd) and ensure it is available on PATH, then click Retry.",
          action: { label: "Retry", onClick: actions2.onRefresh }
        })
      );
      shell.appendChild(body);
      return () => {
        for (const h of handles) h.dispose();
        shell.remove();
      };
    }
    if (state2.workspace && !state2.workspace.initialized) {
      const body = document.createElement("div");
      body.className = "ocbd-scroll";
      track(
        mountEmpty(body, {
          title: "Beads not initialized",
          body: state2.workspace.errorMessage ?? "This project does not have a .beads/ directory yet. Run `bd init` in the project root to start tracking issues.",
          action: { label: "Copy bd init", onClick: actions2.onCopyBdInit }
        })
      );
      shell.appendChild(body);
      return () => {
        for (const h of handles) h.dispose();
        shell.remove();
      };
    }
    const toolbar = document.createElement("div");
    toolbar.className = "ocbd-toolbar";
    shell.appendChild(toolbar);
    const tabsWrap = document.createElement("div");
    tabsWrap.className = "ocbd-tabs-wrap";
    toolbar.appendChild(tabsWrap);
    track(
      mountTabs(tabsWrap, {
        items: [
          { id: "ready", label: "Ready" },
          { id: "open", label: "Open" },
          { id: "in_progress", label: "Active" },
          { id: "closed", label: "Closed" },
          { id: "all", label: "All" }
        ],
        activeId: state2.viewFilter,
        onChange: (id) => actions2.onChangeView(id)
      })
    );
    let searchHandle = null;
    const listWrap = document.createElement("div");
    listWrap.className = "ocbd-list-scroll";
    let listHandle = null;
    const renderItems = (query) => {
      const filtered = filterIssuesLocally(state2.issues, query);
      const items = filtered.map((issue) => {
        const metaParts = [formatPriority(issue.priority), formatTypeLabel(issue.issueType)];
        if (issue.assignee) metaParts.push(`@${issue.assignee}`);
        if (issue.labels.length > 0) metaParts.push(issue.labels.join(", "));
        return {
          id: issue.id,
          title: issue.title,
          leading: issue.id,
          subtitle: metaParts.join(" \xB7 "),
          badge: {
            label: formatStatusLabel(issue.status),
            tone: statusTone2(issue.status)
          }
        };
      });
      if (listHandle) {
        listHandle.update({
          items,
          selectedId: state2.selectedId,
          emptyText: query.trim() ? "No beads match your search." : state2.viewFilter === "ready" ? "No unblocked ready beads." : "No beads found for this filter."
        });
      } else {
        listHandle = mountList(listWrap, {
          items,
          selectedId: state2.selectedId,
          ariaLabel: "Beads issues",
          emptyText: query.trim() ? "No beads match your search." : state2.viewFilter === "ready" ? "No unblocked ready beads." : "No beads found for this filter.",
          onSelect: actions2.onSelectIssue
        });
        track(listHandle);
      }
    };
    searchHandle = mountSearchField(toolbar, {
      value: state2.searchQuery,
      placeholder: "Search ID, title, label, assignee\u2026",
      label: "Search beads",
      onChange: (value) => {
        searchHandle?.update({ value });
        actions2.onChangeSearch(value);
        renderItems(value);
      }
    });
    track(searchHandle);
    const filtersRow = document.createElement("div");
    filtersRow.className = "ocbd-filters-row";
    toolbar.appendChild(filtersRow);
    track(
      mountSelect(filtersRow, {
        value: state2.typeFilter,
        label: "Type",
        options: [
          { id: "all", label: "All types" },
          ...BEAD_TYPES.map((type) => ({ id: type, label: formatTypeLabel(type) }))
        ],
        onChange: actions2.onChangeType
      })
    );
    track(
      mountSelect(filtersRow, {
        value: state2.priorityFilter,
        label: "Priority",
        options: [
          { id: "all", label: "All priorities" },
          ...BEAD_PRIORITIES.map((p) => ({ id: String(p), label: formatPriority(p) }))
        ],
        onChange: actions2.onChangePriority
      })
    );
    if (state2.issuesError) {
      const bannerWrap = document.createElement("div");
      bannerWrap.className = "ocbd-banner-wrap";
      track(
        mountBanner(bannerWrap, {
          tone: "error",
          title: "Failed to load beads",
          body: state2.issuesError,
          action: { label: "Retry", onClick: actions2.onRefresh }
        })
      );
      shell.appendChild(bannerWrap);
    }
    shell.appendChild(listWrap);
    if (state2.issuesLoading && state2.issues.length === 0) {
      const center = document.createElement("div");
      center.className = "ocbd-center";
      track(mountSpinner(center, { label: "Loading beads\u2026" }));
      listWrap.appendChild(center);
    } else {
      renderItems(state2.searchQuery);
    }
    return () => {
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  // src/panel/main.ts
  var appRoot = document.getElementById("app");
  if (!appRoot) {
    throw new Error("Missing #app root element.");
  }
  injectPanelStyles(document);
  var host = connectHost();
  var api = new BeadsPanelApi(host);
  var state = createInitialState();
  var projects = [];
  var worktreesByProject = /* @__PURE__ */ new Map();
  var unsubscribeSessions = null;
  var subscribedProjectId = null;
  var workspaceRequestSeq = 0;
  var listRequestSeq = 0;
  var detailRequestSeq = 0;
  var disposeCurrentView = null;
  function render() {
    if (disposeCurrentView) {
      disposeCurrentView();
      disposeCurrentView = null;
    }
    appRoot.replaceChildren();
    if (state.mode === "list") {
      disposeCurrentView = mountListView(appRoot, state, {
        onNew: () => {
          state.mode = "create";
          state.editingOriginal = null;
          state.draft = createEmptyDraft();
          state.saveError = null;
          state.conflictBead = null;
          render();
        },
        onRefresh: () => {
          void refreshAll(true);
        },
        onChangeView: (view) => {
          state.viewFilter = view;
          void loadIssues();
        },
        onChangeType: (type) => {
          state.typeFilter = type;
          void loadIssues();
        },
        onChangePriority: (priority) => {
          state.priorityFilter = priority;
          void loadIssues();
        },
        onChangeSearch: (query) => {
          state.searchQuery = query;
        },
        onSelectIssue: (id) => {
          void openDetail(id);
        },
        onCopyBdInit: () => {
          void host.writeClipboard("bd init").then(
            () => host.toast({ kind: "success", message: "Copied `bd init` to clipboard." }),
            () => host.toast({ kind: "error", message: "Could not copy to clipboard." })
          );
        }
      });
      return;
    }
    if (state.mode === "detail") {
      disposeCurrentView = mountDetailView(appRoot, state, {
        onBack: () => {
          state.mode = "list";
          state.detailError = null;
          render();
        },
        onRefresh: () => {
          if (state.selectedId) {
            void openDetail(state.selectedId);
          }
        },
        onEdit: (bead) => {
          state.mode = "edit";
          state.editingOriginal = bead;
          state.draft = draftFromBead(bead);
          state.saveError = null;
          state.conflictBead = null;
          render();
        },
        onCopyId: async (id) => {
          await host.writeClipboard(id);
        },
        onClaim: async (id) => {
          await runDetailMutation(() => api.claimIssue(state.directory, id), `Claimed ${id}.`);
        },
        onClose: async (id, reason) => {
          await runDetailMutation(() => api.closeIssue(state.directory, id, reason), `Closed ${id}.`);
        },
        onReopen: async (id, reason) => {
          await runDetailMutation(() => api.reopenIssue(state.directory, id, reason), `Reopened ${id}.`);
        },
        onAttach: async (bead) => {
          await attachBead(bead);
        },
        onStartSession: async (bead, mode) => {
          await startSessionForBead(bead, mode);
        },
        onLinkSession: async (bead) => {
          await linkActiveSession(bead);
        },
        onUnlinkSession: async (session, bead) => {
          await unlinkSession(session, bead);
        },
        onOpenSession: async (sessionId) => {
          try {
            await host.openSession(sessionId);
          } catch (error) {
            void host.toast({
              kind: "error",
              message: error instanceof Error ? error.message : "Could not open session."
            });
          }
        },
        onSelectDependency: (id) => {
          void openDetail(id);
        },
        onOpenUrl: (url) => {
          void host.openUrl(url);
        }
      });
      return;
    }
    disposeCurrentView = mountEditorView(appRoot, state, {
      onChangeDraft: (draft) => {
        state.draft = draft;
      },
      onSave: async (options) => {
        await saveDraft(options?.force === true);
      },
      onCancel: () => {
        state.saveError = null;
        state.conflictBead = null;
        if (state.mode === "edit" && state.selectedBead) {
          state.mode = "detail";
        } else {
          state.mode = "list";
        }
        state.draft = null;
        state.editingOriginal = null;
        render();
      },
      onReloadLatest: (latest) => {
        state.selectedBead = latest;
        state.editingOriginal = latest;
        state.draft = draftFromBead(latest);
        state.conflictBead = null;
        state.saveError = null;
        render();
      },
      onOpenUrl: (url) => {
        void host.openUrl(url);
      }
    });
  }
  async function runDetailMutation(fn, successMessage) {
    try {
      const updated = await fn();
      state.selectedBead = updated;
      state.selectedId = updated.id;
      state.detailError = null;
      void host.toast({ kind: "success", message: successMessage });
      void loadIssues(false);
      render();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Action failed.";
      void host.toast({ kind: "error", message });
    }
  }
  async function attachBead(bead) {
    try {
      await host.attach({
        providerId: "beads",
        id: bead.id,
        title: bead.title,
        url: beadUrl(bead.id),
        kind: "issue",
        text: formatBeadContext(bead),
        author: bead.assignee,
        data: {
          id: bead.id,
          status: bead.status,
          priority: bead.priority,
          issueType: bead.issueType
        }
      });
      void host.toast({ kind: "success", message: `Attached ${bead.id} to chat.` });
    } catch (error) {
      void host.toast({
        kind: "error",
        message: error instanceof Error ? error.message : "Failed to attach bead."
      });
    }
  }
  async function startSessionForBead(bead, mode) {
    try {
      const result = await host.startSession({
        providerId: "beads",
        id: bead.id,
        title: bead.title,
        url: beadUrl(bead.id),
        kind: "issue",
        text: formatBeadContext(bead),
        author: bead.assignee,
        projectId: state.projectId ?? void 0,
        navigation: "open",
        worktree: mode === "worktree" ? { kind: "new", name: buildWorktreeBranchName(bead) } : false,
        data: {
          id: bead.id,
          status: bead.status,
          priority: bead.priority,
          issueType: bead.issueType
        }
      });
      if (result.sessionId === null) {
        void host.toast({
          kind: "error",
          message: `Worktree "${result.worktree.name}" was created, but session start failed (${result.failure}). Avoid retrying immediately to prevent creating a duplicate worktree.`,
          persistent: true
        });
        return;
      }
      if (result.linked === false) {
        void host.toast({
          kind: "info",
          message: `Started session for ${bead.id}, though saving the bead link failed.`
        });
      } else if (result.sent === "no-model" || result.sent === "failed") {
        void host.toast({
          kind: "info",
          message: `Session created for ${bead.id}, but the initial prompt was not sent (${result.sent}).`
        });
      } else {
        void host.toast({
          kind: "success",
          message: mode === "worktree" ? `Started worktree session for ${bead.id}.` : `Started session for ${bead.id}.`
        });
      }
    } catch (error) {
      void host.toast({
        kind: "error",
        message: error instanceof Error ? error.message : "Failed to start session."
      });
    }
  }
  async function linkActiveSession(bead) {
    if (!state.session) return;
    try {
      await host.sessionLink({
        providerId: "beads",
        id: bead.id,
        title: bead.title,
        url: beadUrl(bead.id),
        kind: "issue",
        text: formatBeadContext(bead),
        author: bead.assignee,
        ...state.supportsSessionLinks ? { sessionId: state.session.id } : {},
        data: {
          id: bead.id,
          status: bead.status,
          priority: bead.priority,
          issueType: bead.issueType
        }
      });
      void host.toast({ kind: "success", message: `Linked ${bead.id} to current chat.` });
    } catch (error) {
      void host.toast({
        kind: "error",
        message: error instanceof Error ? error.message : "Failed to link bead."
      });
    }
  }
  async function unlinkSession(session, bead) {
    try {
      await host.sessionUnlink({
        url: beadUrl(bead.id),
        sessionId: session.id
      });
      void host.toast({ kind: "success", message: `Unlinked ${bead.id} from session.` });
    } catch (error) {
      void host.toast({
        kind: "error",
        message: error instanceof Error ? error.message : "Failed to unlink session."
      });
    }
  }
  async function loadWorkspace(forceRefresh = false) {
    const seq = ++workspaceRequestSeq;
    const targetDir = state.directory;
    if (!targetDir) {
      state.workspace = null;
      state.workspaceError = null;
      state.workspaceLoading = false;
      render();
      return false;
    }
    state.workspaceLoading = true;
    state.workspaceError = null;
    if (state.mode === "list") render();
    try {
      const workspace = await api.getWorkspaceStatus(targetDir, forceRefresh);
      if (seq !== workspaceRequestSeq || state.directory !== targetDir) {
        return false;
      }
      state.workspace = workspace;
      state.workspaceLoading = false;
      state.workspaceError = null;
      const ready = workspace.bdAvailable && workspace.initialized;
      if (!ready || state.mode === "list") {
        render();
      }
      return ready;
    } catch (error) {
      if (seq !== workspaceRequestSeq || state.directory !== targetDir) {
        return false;
      }
      state.workspaceLoading = false;
      if (error instanceof PanelApiError) {
        state.workspaceError = { code: error.code, message: error.message };
      } else {
        state.workspaceError = {
          code: "REQUEST_FAILED",
          message: error instanceof Error ? error.message : String(error)
        };
      }
      render();
      return false;
    }
  }
  async function loadIssues(showSpinner = true) {
    if (!state.directory || !state.workspace?.initialized || state.workspaceError) {
      if (state.mode === "list") render();
      return;
    }
    const seq = ++listRequestSeq;
    if (showSpinner) state.issuesLoading = true;
    state.issuesError = null;
    if (state.mode === "list") render();
    try {
      const issues = await api.listIssues({
        directory: state.directory,
        view: state.viewFilter,
        type: state.typeFilter !== "all" ? state.typeFilter : void 0,
        priority: state.priorityFilter !== "all" ? Number(state.priorityFilter) : void 0
      });
      if (seq !== listRequestSeq) return;
      state.issues = issues;
      state.issuesLoading = false;
      state.issuesError = null;
      if (state.mode === "list") render();
    } catch (error) {
      if (seq !== listRequestSeq) return;
      state.issuesLoading = false;
      state.issuesError = error instanceof Error ? error.message : "Failed to load beads.";
      if (state.mode === "list") render();
    }
  }
  async function openDetail(id) {
    if (!state.directory) return;
    const seq = ++detailRequestSeq;
    state.selectedId = id;
    state.mode = "detail";
    state.detailLoading = true;
    state.detailError = null;
    if (state.selectedBead?.id !== id) {
      state.selectedBead = null;
    }
    render();
    try {
      const bead = await api.showIssue(state.directory, id);
      if (seq !== detailRequestSeq) return;
      state.selectedBead = bead;
      state.detailLoading = false;
      state.detailError = null;
      if (state.mode === "detail") render();
    } catch (error) {
      if (seq !== detailRequestSeq) return;
      state.detailLoading = false;
      state.detailError = error instanceof Error ? error.message : `Failed to load bead ${id}.`;
      if (state.mode === "detail") render();
    }
  }
  async function saveDraft(force) {
    if (!state.directory || !state.draft) return;
    const draft = state.draft;
    const labels = parseLabelsInput(draft.labelsInput);
    state.saving = true;
    state.saveError = null;
    render();
    try {
      let saved;
      if (state.mode === "edit" && state.editingOriginal) {
        saved = await api.updateIssue(state.editingOriginal.id, {
          directory: state.directory,
          expectedUpdatedAt: state.editingOriginal.updatedAt || void 0,
          force,
          title: draft.title.trim(),
          status: draft.status,
          issueType: draft.issueType,
          priority: draft.priority,
          assignee: draft.assignee.trim(),
          labels,
          description: draft.description,
          design: draft.design,
          acceptanceCriteria: draft.acceptanceCriteria,
          notes: draft.notes
        });
        void host.toast({ kind: "success", message: `Saved ${saved.id}.` });
      } else {
        saved = await api.createIssue({
          directory: state.directory,
          title: draft.title.trim(),
          issueType: draft.issueType,
          priority: draft.priority,
          assignee: draft.assignee.trim() || void 0,
          labels,
          description: draft.description || void 0,
          design: draft.design || void 0,
          acceptanceCriteria: draft.acceptanceCriteria || void 0,
          notes: draft.notes || void 0
        });
        void host.toast({ kind: "success", message: `Created ${saved.id}.` });
      }
      state.saving = false;
      state.conflictBead = null;
      state.saveError = null;
      state.draft = null;
      state.editingOriginal = null;
      state.selectedId = saved.id;
      state.selectedBead = saved;
      state.mode = "detail";
      render();
      void loadIssues(false);
    } catch (error) {
      state.saving = false;
      if (error instanceof PanelApiError && error.code === "CONFLICT" && error.current) {
        state.conflictBead = error.current;
        state.saveError = null;
      } else {
        state.saveError = error instanceof Error ? error.message : "Failed to save bead.";
      }
      render();
    }
  }
  async function refreshAll(forceWorkspace = false) {
    const ready = await loadWorkspace(forceWorkspace);
    if (!ready) return;
    if (state.mode === "list") {
      await loadIssues();
    } else if (state.mode === "detail" && state.selectedId) {
      await openDetail(state.selectedId);
      void loadIssues(false);
    } else if (state.mode === "edit" && state.editingOriginal) {
      try {
        const latest = await api.showIssue(state.directory, state.editingOriginal.id);
        if (latest.updatedAt && latest.updatedAt !== state.editingOriginal.updatedAt) {
          state.conflictBead = latest;
          render();
        }
      } catch {
      }
    }
  }
  async function syncProjectSubscription() {
    let matched = matchProjectForDirectory(state.directory, projects, worktreesByProject);
    if (!matched && state.directory) {
      for (const project of projects) {
        if (worktreesByProject.has(project.id)) continue;
        try {
          const snap = await host.listWorktrees(project.id);
          worktreesByProject.set(project.id, snap.worktrees);
        } catch {
        }
      }
      matched = matchProjectForDirectory(state.directory, projects, worktreesByProject);
    }
    state.projectId = matched?.id ?? null;
    if (state.projectId === subscribedProjectId) return;
    if (unsubscribeSessions) {
      unsubscribeSessions();
      unsubscribeSessions = null;
    }
    subscribedProjectId = state.projectId;
    state.sessions = [];
    if (!state.projectId) {
      if (state.mode === "detail") render();
      return;
    }
    try {
      const projectId = state.projectId;
      const unsub = await host.onSessions(projectId, (snapshot) => {
        if (subscribedProjectId !== projectId) return;
        state.sessions = snapshot.sessions;
        if (state.mode === "detail") render();
      });
      if (subscribedProjectId === projectId) {
        unsubscribeSessions = unsub;
      } else {
        unsub();
      }
    } catch {
    }
  }
  var mounted = false;
  host.onReady((ctx) => {
    applyHostReady(ctx, document.documentElement);
    state.supportsSessionLinks = Boolean(ctx.features?.sessionLinks);
    if (mounted) return;
    mounted = true;
    state.directory = ctx.directory;
    state.session = ctx.session;
    host.onProjects((snapshot) => {
      projects = snapshot.projects;
      void syncProjectSubscription();
    }).catch(() => {
    });
    host.onDirectory((directory) => {
      const changed = directory !== state.directory;
      state.directory = directory;
      if (changed) {
        workspaceRequestSeq += 1;
        listRequestSeq += 1;
        detailRequestSeq += 1;
        state.workspace = null;
        state.workspaceError = null;
        state.workspaceLoading = false;
        state.mode = "list";
        state.selectedId = null;
        state.selectedBead = null;
        state.editingOriginal = null;
        state.draft = null;
        state.conflictBead = null;
        state.detailError = null;
        state.saveError = null;
        state.issues = [];
        state.issuesError = null;
        state.issuesLoading = false;
        render();
        void syncProjectSubscription();
        void refreshAll(true);
      }
    });
    host.onSession((session) => {
      state.session = session;
      if (state.mode === "detail") render();
    });
    host.onSessionLifecycle((event) => {
      if (event.phase === "completed" && state.workspace?.initialized) {
        void refreshAll(false);
      }
    });
    host.onItem((item) => {
      if (item && isGuestAttachItem(item) && item.providerId === "beads" && item.id) {
        void (async () => {
          if (!state.workspace?.initialized) {
            const ready = await loadWorkspace(false);
            if (!ready) return;
          }
          await openDetail(item.id);
        })();
      }
    });
    render();
    void syncProjectSubscription();
    if (state.directory) {
      void refreshAll(false);
    }
  });
})();
