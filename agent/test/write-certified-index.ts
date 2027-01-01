// Run explicitly from a reviewed source checkout. No host agent mount is read.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadAgentConfig } from '../src/config.js';
import { publicIndex } from './certified-dependencies.js';

const root = new URL('../../../', import.meta.url);
const config = loadAgentConfig(fileURLToPath(new URL('agents/',root)));
if (config.state !== 'ready') throw Error('Check the agent configuration before updating the index');
const index = publicIndex(config.certified_queries);
writeFileSync(new URL('platform/src/shipped-examples.json',root), JSON.stringify(index,null,2) + '\n');
console.log(`Indexed ${index.examples.length} public certified examples for the standalone view editor.`);
