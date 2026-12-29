# Releasing to npm

Six packages are ready for npm: `@okayed/engine`, `@okayed/grant`, `@okayed/client`, `@okayed/verify`,
`@okayed/approver` and `@okayed/mcp`. Nothing has been published yet. The rest of the workspace runs from source and stays off npm.

```bash
pnpm packages:check
```

This builds the packages, packs them as npm would get them, installs them in an empty project, and runs the
[test kit](../testkit/README.md) there. The tarballs are left in `dist/npm`.

## Publishing

1. Create the free `okayed` organization on npmjs.com, which gives you the `@okayed` scope. The plain name `okayed`
   belongs to another project.
2. Set the same new version in all six `package.json` files, commit it, and tag the commit `v<version>`.
3. Run `pnpm packages:check`, then `npm login`.
4. Publish. pnpm goes in dependency order and skips versions that are already on npm. Use `--dry-run` first to see what
   it would do.

```bash
pnpm --filter @okayed/mcp... --filter @okayed/verify... --filter @okayed/approver... publish --dry-run
pnpm --filter @okayed/mcp... --filter @okayed/verify... --filter @okayed/approver... publish
```

A published version can't be replaced, and can be removed only for a short time.

In the workspace the packages point at their TypeScript source, so there's nothing to build while you work.
`publishConfig` in each `package.json` swaps in the built files when it's packed.
