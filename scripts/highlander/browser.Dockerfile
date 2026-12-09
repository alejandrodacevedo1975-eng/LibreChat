FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium coreutils \
    && rm -rf /var/lib/apt/lists/*
USER 65532:65532
ENV HOME=/tmp
ENTRYPOINT ["/usr/bin/timeout", "20s", "/usr/bin/chromium"]
