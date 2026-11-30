import os from "node:os";
import path from "node:path";

// Where the frozen real-data copy and its baseline live: outside the repo, because they hold real names and numbers.
export const BASELINE_DIR = process.env.DIGIORBIT_BASELINE_DIR || path.join(os.homedir(), ".digiorbit-baseline");
