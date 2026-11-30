# @mark1russell7/netdiag-cli

## 0.5.27

### Patch Changes

- 8b27624: The lockfile takes new versions of the build tools. The built files change, but the API does not change.
- b474243: The function `lookupNames` gives the parts of each name: the zones of the name and of its aliases, the name servers and the registrar of each zone, and the root CA of its certificate. `nameRecords` gives the records from the facts. The command `netdiag names` operates the lookup.
- Updated dependencies [689da7b]
- Updated dependencies [727772a]
- Updated dependencies [8b27624]
- Updated dependencies [b474243]
- Updated dependencies [e3f5452]
  - @mark1russell7/netdiag@0.13.3
