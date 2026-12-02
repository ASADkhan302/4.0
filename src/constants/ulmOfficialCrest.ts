import React from "react";
import { ULM_OFFICIAL_CREST_SRC, ULM_OFFICIAL_CREST_ASSET_PATH, syncAppDesktopAndFaviconIcon } from "./ulmOfficialAssets";
import { DEFAULT_UNIVERSITY_EMBLEM_DATA_URI } from "../utils/themeTransition";

export { ULM_OFFICIAL_CREST_SRC, ULM_OFFICIAL_CREST_ASSET_PATH, syncAppDesktopAndFaviconIcon, DEFAULT_UNIVERSITY_EMBLEM_DATA_URI };
export const ULM_OFFICIAL_CREST_DATA_URI = DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;
export const ULM_CREST_URL = DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;
export const ULM_CREST_FALLBACK_PATH = DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;

export const handleCrestFallback = (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
  const img = e.currentTarget;
  if (img.src !== DEFAULT_UNIVERSITY_EMBLEM_DATA_URI) {
    img.onerror = null;
    img.src = DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;
  }
};

export const ULM_CREST_IMG_Props = {
  src: DEFAULT_UNIVERSITY_EMBLEM_DATA_URI,
  alt: "University Academic Emblem",
  draggable: false,
  onError: handleCrestFallback,
};

export const ULM_CREST_IMG_PROPS = ULM_CREST_IMG_Props;

export default DEFAULT_UNIVERSITY_EMBLEM_DATA_URI;
