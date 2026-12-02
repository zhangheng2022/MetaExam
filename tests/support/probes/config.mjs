import { readFileSync } from 'node:fs';
export default JSON.parse(readFileSync(process.env.METAEXAM_PROBE_CONFIG, 'utf8'));
