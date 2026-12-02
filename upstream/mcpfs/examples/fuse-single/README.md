# One MCP server over FUSE

Run from the repository root on Linux with Cargo, Python 3, Bash,
`mountpoint`, `fusermount3`, and access to `/dev/fuse`.

```sh
./examples/fuse-single/run.sh
```

The demo launches a bundled stdio MCP server, mounts it in a temporary directory,
searches for tools, reads a resource and skill, and runs `do_stuff --foo 7`. The
tool returns `{"foo":7}`. The demo unmounts and stops the server on exit.
