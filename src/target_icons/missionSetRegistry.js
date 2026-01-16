const missionSetSvgModules = import.meta.glob(
  "../assets/target_icons/mission_sets/*/*.svg",
  {eager: false}
);

const missionSetFolders = Array.from(
  new Set(
    Object.keys(missionSetSvgModules).map((path) => {
      const segments = path.split("/");
      return segments.length >= 2 ? segments[segments.length - 2] : null;
    }).filter(Boolean)
  )
).sort((a, b) => a.localeCompare(b, undefined, {sensitivity: "base"}));

function normaliseToken(token = "") {
  return token
    .toString()
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

const folderLookup = new Map();
missionSetFolders.forEach((folder) => {
  folderLookup.set(normaliseToken(folder), folder);
});

const DEFAULT_MISSION_SET = folderLookup.get(normaliseToken("Default"))
  ?? missionSetFolders[0]
  ?? null;

function formatLabel(folder) {
  if (!folder) {
    return "";
  }
  const parts = folder.split(/[\s_-]+/g);
  return parts
    .filter(Boolean)
    .map((part) => {
      const upper = part.toUpperCase();
      if (upper === part && part.length > 1) {
        return part;
      }
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}

const AVAILABLE_MISSION_SETS = missionSetFolders.map((folder) => ({
  id: folder,
  label: formatLabel(folder),
}));

function resolveMissionSetFolder(name) {
  if (!name) {
    return DEFAULT_MISSION_SET;
  }
  const direct = folderLookup.get(normaliseToken(name));
  if (direct) {
    return direct;
  }
  // Try stripping common suffixes or prefixes
  const trimmed = name.toString().trim();
  if (folderLookup.has(normaliseToken(trimmed))) {
    return folderLookup.get(normaliseToken(trimmed));
  }
  return DEFAULT_MISSION_SET ?? trimmed;
}

function getMissionSetLabel(name) {
  if (!name) {
    return formatLabel(DEFAULT_MISSION_SET);
  }
  const resolved = resolveMissionSetFolder(name);
  const found = AVAILABLE_MISSION_SETS.find((set) => set.id === resolved);
  if (found) {
    return found.label;
  }
  return formatLabel(resolved);
}

export {
  AVAILABLE_MISSION_SETS,
  DEFAULT_MISSION_SET,
  resolveMissionSetFolder,
  getMissionSetLabel,
};

