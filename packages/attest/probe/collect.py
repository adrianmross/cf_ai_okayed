"""Finds a whole key record in the probe's console output (stdin) and writes it to $OUT."""
import base64, hashlib, json, os, re, sys

rounds = {}
for m in re.finditer(r"OKAYED (\d+) (\d+) (\d+) ([0-9a-f]{64}) (\S+) \.", sys.stdin.read()):
    n, i, total, digest, part = m.groups()
    # Every round prints the same record, so a line lost in one is taken from another.
    rounds.setdefault((digest, int(total)), {})[int(i)] = part
for (digest, total), parts in rounds.items():
    if len(parts) != total:
        continue
    try:
        data = base64.b64decode("".join(parts[i] for i in range(total)))
    except ValueError:
        continue
    if hashlib.sha256(data).hexdigest() == digest:
        with open(os.environ["OUT"], "w") as f:
            json.dump({"image": os.environ["DIGEST"], **json.loads(data)}, f, indent=2)
        sys.exit(0)
sys.exit(1)
