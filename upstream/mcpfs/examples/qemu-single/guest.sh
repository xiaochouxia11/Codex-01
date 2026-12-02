#!/bin/bash
set -euo pipefail

ls /mcp
/mcp/search --tools 'return the arguments'
dd if=/mcp/resources/foo/a/b/c bs=512 count=1 2>/dev/null
cat /mcp/skills/org/demo/SKILL.md
/mcp/tools/do_stuff --foo 7
