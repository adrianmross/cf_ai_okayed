#!/usr/bin/env bash
# Gets one real attestation from Google Confidential Space, then deletes everything it made.
#
#   bash packages/attest/probe/run.sh PROJECT_ID [ZONE]
#
# Run it in Google Cloud Shell, where gcloud and docker are ready. The project needs billing turned on. It makes a
# service account, an image repository and one n2d-standard-2 VM, for about ten minutes. The VM deletes itself after
# 30 minutes even if this script is cut off.
set -euo pipefail

PROJECT=${1:?usage: run.sh PROJECT_ID [ZONE]}
ZONE=${2:-us-central1-a}
REGION=${ZONE%-*}
NAME=okayed-attest-test
OUT=${OUT:-$HOME/okayed-attestation.json}
SA=$NAME@$PROJECT.iam.gserviceaccount.com
ROLES="roles/confidentialcomputing.workloadUser roles/artifactregistry.reader"
gc() { gcloud --quiet --project "$PROJECT" "$@"; }
cd "$(dirname "$0")/../../.."

# Refuse to go on if any of these is already there, so that the cleanup only ever deletes what this run made.
gc services enable compute.googleapis.com confidentialcomputing.googleapis.com artifactregistry.googleapis.com
if gc iam service-accounts describe "$SA" >/dev/null 2>&1 ||
  gc artifacts repositories describe "$NAME" --location "$REGION" >/dev/null 2>&1 ||
  gc compute instances describe "$NAME" --zone "$ZONE" >/dev/null 2>&1; then
  echo "Something called $NAME is already in $PROJECT. Delete it first, or use another project." >&2
  exit 1
fi

cleanup() {
  echo "Deleting what this made…"
  gc compute instances delete "$NAME" --zone "$ZONE" >/dev/null 2>&1 || true
  gc artifacts repositories delete "$NAME" --location "$REGION" >/dev/null 2>&1 || true
  for r in $ROLES; do gc projects remove-iam-policy-binding "$PROJECT" --member "serviceAccount:$SA" --role "$r" --condition None >/dev/null 2>&1 || true; done
  gc iam service-accounts delete "$SA" >/dev/null 2>&1 || true
  echo "Left over (nothing listed means nothing left):"
  gc compute instances list --filter "name=$NAME" --format "value(name)" || true
  gc artifacts repositories list --filter "name~$NAME" --format "value(name)" 2>/dev/null || true
  gc iam service-accounts list --filter "email=$SA" --format "value(email)" || true
}
trap cleanup EXIT

gc iam service-accounts create "$NAME" --display-name "okayed attestation test"
for r in $ROLES; do
  # A new service account can take a few seconds to be known everywhere.
  for try in 1 2 3 4 5 6; do
    gc projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$SA" --role "$r" --condition None >/dev/null 2>&1 && break
    [ "$try" = 6 ] && { echo "Couldn't grant $r" >&2; exit 1; }
    sleep 5
  done
done
gc artifacts repositories create "$NAME" --location "$REGION" --repository-format docker
gc auth configure-docker "$REGION-docker.pkg.dev"

IMAGE=$REGION-docker.pkg.dev/$PROJECT/$NAME/probe
# One plain image and no index around it, so that the digest pushed is the digest Google reports.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1
docker build --platform linux/amd64 -t "$IMAGE" -f packages/attest/probe/Dockerfile .
DIGEST=$(docker push "$IMAGE" | tee /dev/stderr | sed -n 's/.*digest: \(sha256:[0-9a-f]\{64\}\).*/\1/p' | tail -1)
[ -n "$DIGEST" ] || { echo "The push gave no digest" >&2; exit 1; }

gc compute instances create "$NAME" --zone "$ZONE" \
  --machine-type n2d-standard-2 --min-cpu-platform "AMD Milan" --confidential-compute-type SEV \
  --maintenance-policy MIGRATE --shielded-secure-boot \
  --max-run-duration 30m --instance-termination-action DELETE \
  --image-project confidential-space-images --image-family confidential-space \
  --service-account "$SA" --scopes cloud-platform \
  --metadata "^~^tee-image-reference=$IMAGE@$DIGEST~tee-container-log-redirect=serial"

echo "Waiting for the VM to print its key record…"
for _ in $(seq 60); do
  sleep 10
  # Only the last megabyte is kept, and the record is printed again every 15 seconds.
  LOG=$(gc compute instances get-serial-port-output "$NAME" --zone "$ZONE" 2>/dev/null | tr -d '\r' || true)
  if DIGEST=$DIGEST OUT=$OUT python3 packages/attest/probe/collect.py <<<"$LOG"; then
    echo "Saved to $OUT"
    exit 0
  fi
done
echo "Nothing came. The end of the VM's console:" >&2
tail -40 <<<"$LOG" >&2
exit 1
