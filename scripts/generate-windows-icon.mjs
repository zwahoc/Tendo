import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import pngToIco from 'png-to-ico';

const root = process.cwd();
const source = path.join(root, 'assets', 'tendo-app-icon.png');
const target = path.join(root, 'assets', 'tendo-app-icon.ico');

await writeFile(target, await pngToIco(source));
console.log(`Generated ${path.relative(root, target)} from ${path.relative(root, source)}.`);
