import { pruneOldImages } from "../src/lib/content";
import { mainDocRoot } from "../src/lib/paths";

const result = await pruneOldImages(mainDocRoot);
console.log(`Old image cleanup: scanned=${result.scanned}, retained=${result.retained}, removed=${result.removed}`);
