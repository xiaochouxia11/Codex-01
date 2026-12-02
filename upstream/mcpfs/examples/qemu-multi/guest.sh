#!/bin/bash
set -euo pipefail

ls /mcp
ls /mcp/alpha/tools /mcp/beta/tools
/mcp/search --tools 'return the arguments'
/mcp/tools/alpha:do_stuff --foo 7
/mcp/tools/beta:do_stuff --foo 8
/mcp/tools/beta_only --foo 9
