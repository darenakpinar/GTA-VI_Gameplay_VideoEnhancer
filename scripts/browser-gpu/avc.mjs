// Pinned Mediabunny exposes the SPS parser internally. Bundle only these two functions.
export {
  parseAvcSps,
  deserializeAvcDecoderConfigurationRecord,
} from "../../node_modules/mediabunny/dist/modules/src/codec-data.js";
