# The container of the one-hour test. Build it from the repository's root; run.sh does.
FROM node:22-slim AS build
WORKDIR /src
COPY . .
RUN npm install -g pnpm@10.28.0 && pnpm install --frozen-lockfile --filter "@okayed/attest..." && pnpm --filter @okayed/attest build:probe

# No shell and no package manager, so what runs is the one file below.
FROM gcr.io/distroless/nodejs22-debian12:nonroot@sha256:13593b7570658e8477de39e2f4a1dd25db2f836d68a0ba771251572d23bb4f8e
COPY --from=build /src/packages/attest/dist/probe.mjs /probe.mjs
# Lets the console show what the probe prints, which is all public. A real okayed image must leave this out, and
# must not allow env or command changes, which are refused unless a label allows them.
LABEL "tee.launch_policy.log_redirect"="always"
CMD ["/probe.mjs"]
