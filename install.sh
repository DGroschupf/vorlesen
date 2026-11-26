#!/bin/sh
# Install the server dependencies and the VS Code extension.
set -eu
cd "$(dirname "$0")"
(cd server && uv sync --no-dev)
(cd extension && npx --yes @vscode/vsce@3 package --allow-missing-repository --skip-license -o vorlesen.vsix \
  && code --install-extension vorlesen.vsix --force)
echo "Fertig. In VS Code: Developer: Reload Window"
