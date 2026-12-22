---
"@mark1russell7/netdiag-cli": patch
---

`netdiag check` keeps the history of the good checks. After a check with the diagnosis `none`, it writes a keyed hash of the root of each host to the data folder of the user. The next check compares the root with that hash, so a private root that a good check saw is not a sign of an interception. The key is a file of 32 random bytes that only the user can read. The files hold no host name, no address and no root. `--no-history` turns it off.
