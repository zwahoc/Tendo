const major = Number(process.versions.node.split('.')[0]);

if (major < 24 || major >= 26) {
  console.error(`Tendo development and packaging require Node 24 or 25. Current runtime: ${process.version}. Run \`nvm use\` or place Node 24 first on PATH, then try again.`);
  process.exit(1);
}
