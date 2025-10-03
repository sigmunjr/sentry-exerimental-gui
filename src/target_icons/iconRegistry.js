const rawModules = import.meta.glob("../assets/target_icons/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
});

const urlModules = import.meta.glob("../assets/target_icons/*.svg", {
  query: "?url",
  import: "default",
  eager: true,
});

const ICON_STORE = new Map();

Object.keys(urlModules).forEach((path) => {
  const name = path.split("/").pop()?.replace(/\.svg$/i, "");
  if (!name) {
    return;
  }
  ICON_STORE.set(name, {
    raw: rawModules[path],
    url: urlModules[path],
  });
});

const DEFAULT_ICON_KEY = "clutter";
const PLATFORM_ICON_KEY = "platform_friendly";

function normaliseLabel(label = "") {
  return label
    .toString()
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function resolveIconKey(label, variant = "hostile") {
  const slug = normaliseLabel(label);
  if (!slug) {
    return null;
  }
  const candidates = [];
  if (variant) {
    candidates.push(`${slug}_${variant}`);
  }
  candidates.push(slug);
  for (const candidate of candidates) {
    if (ICON_STORE.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

function getIconRecord(key) {
  return ICON_STORE.get(key) ?? ICON_STORE.get(DEFAULT_ICON_KEY);
}

export function getTargetIconDescriptor(label, {variant = "hostile"} = {}) {
  const key = resolveIconKey(label, variant) ?? DEFAULT_ICON_KEY;
  const record = getIconRecord(key);
  return {
    key,
    raw: record?.raw ?? ICON_STORE.get(DEFAULT_ICON_KEY)?.raw ?? "",
    url: record?.url ?? ICON_STORE.get(DEFAULT_ICON_KEY)?.url ?? "",
  };
}

export function getIconSvg(label, options) {
  return getTargetIconDescriptor(label, options).raw;
}

export function getIconUrl(label, options) {
  return getTargetIconDescriptor(label, options).url;
}

export function getIconDescriptorByKey(key, fallbackLabel = "") {
  if (key && ICON_STORE.has(key)) {
    const record = getIconRecord(key);
    return {
      key,
      raw: record?.raw ?? ICON_STORE.get(DEFAULT_ICON_KEY)?.raw ?? "",
      url: record?.url ?? ICON_STORE.get(DEFAULT_ICON_KEY)?.url ?? "",
    };
  }
  return getTargetIconDescriptor(fallbackLabel);
}

export function getPlatformIconDescriptor() {
  const record = getIconRecord(PLATFORM_ICON_KEY);
  return {
    key: PLATFORM_ICON_KEY,
    raw: record?.raw ?? ICON_STORE.get(DEFAULT_ICON_KEY)?.raw ?? "",
    url: record?.url ?? ICON_STORE.get(DEFAULT_ICON_KEY)?.url ?? "",
  };
}

export {DEFAULT_ICON_KEY, PLATFORM_ICON_KEY};
