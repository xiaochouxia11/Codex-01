# Multiple MCP servers over FUSE

Run from the repository root on Linux with Cargo, Python 3, Bash,
`mountpoint`, `fusermount3`, and access to `/dev/fuse`.

```sh
./examples/fuse-multi/run.sh
```

The demo starts two bundled stdio MCP servers called `alpha` and `beta`. It
lists their individual namespaces and searches the merged view. Both servers
provide `do_stuff`, so the merged view contains `tools/alpha:do_stuff` and
`tools/beta:do_stuff`. The unique `tools/beta_only` keeps its name. Each
invocation prints the fixture identity and arguments. The demo unmounts and
stops the servers on exit.
