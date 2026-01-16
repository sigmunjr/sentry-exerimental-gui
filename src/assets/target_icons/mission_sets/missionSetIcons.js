// target_icons/mission_sets/missionSetIcons.js

// Støttet klasseliste (navnene må samsvare med filene i mission_set)
export const CLASS_FILE_BASENAMES = {
    clutter: "clutter.svg",
    clutter_firstpri: "clutter_firstpri.svg",
    person: "person.svg",
    vehicle: "vehicle.svg",
    vehicle_friendly: "vehicle_friendly.svg",
    uav: "uav.svg",
    uav_friendly: "uav_friendly.svg",
    uav_firstpri: "uav_firstpri.svg",
    airplane: "airplane.svg",
    bird: "bird.svg",
    helicopter: "helicopter.svg",
    boat: "boat.svg",
    interceptor: "interceptor.svg",
    target: "target.svg",
};

export const DEFAULT_PLATFORM_FILE = "platform.svg";

// Tall -> navn (som før)
export function classIdToName(idOrName) {
    if (typeof idOrName === "string") return idOrName.toLowerCase();
    const map = {
        0: "clutter",
        1: "person",
        2: "vehicle",
        3: "uav",
        4: "airplane",
        5: "bird",
        6: "helicopter",
        7: "boat",
    };
    return map[idOrName] ?? "clutter";
}

/**
 * Bygger en trygg URL til en ikonfil i en gitt mission set.
 * Bruker `new URL(..., import.meta.url)` slik at Vite/Rollup/Webpack kan bundle det.
 */
export function missionIconUrl(missionSetName, classNameOrPlatformFile, { isPlatform = false } = {}) {
    const folder = `../mission_sets/${missionSetName}/`;
    const file = isPlatform
        ? classNameOrPlatformFile || DEFAULT_PLATFORM_FILE
        : CLASS_FILE_BASENAMES[classNameOrPlatformFile] || CLASS_FILE_BASENAMES.clutter;

    // NB: denne filen ligger i .../target_icons/mission_sets/missionSetIcons.js
    // Derfor må vi gå ett nivå opp (../) i new URL.
    return new URL(folder + file, import.meta.url).href;
}

/**
 * Henter URL med fallback:
 *  1) prøv valgt mission set
 *  2) fall tilbake til 'default'
 */
export function missionIconUrlWithFallback(missionSetName, className, { isPlatform = false, overrideFile = null } = {}) {
    try {
        return missionIconUrl(missionSetName, overrideFile || className, { isPlatform });
    } catch {
        // fall back to default
        return missionIconUrl("default", overrideFile || className, { isPlatform });
    }
}
