# syntax=docker/dockerfile:1.7
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS packages
ARG WORKER
COPY build.lock /tmp/build.lock
COPY ${WORKER}.lock /tmp/worker.lock
RUN python -m pip download --disable-pip-version-check --require-hashes --no-deps \
      --only-binary=:all: -r /tmp/build.lock -d /dist
RUN --network=none python -m pip install --disable-pip-version-check --no-index \
      --find-links=/dist --require-hashes --no-deps -r /tmp/build.lock
RUN python -m pip download --disable-pip-version-check --require-hashes --no-deps \
      --no-build-isolation -r /tmp/worker.lock -d /dist
RUN --network=none python -m pip install --disable-pip-version-check --no-index \
      --find-links=/dist --require-hashes --no-deps --no-build-isolation -r /tmp/worker.lock \
    && python -m pip check

FROM packages AS openhands
ENV HOME=/tmp
USER 65532:65532
ENTRYPOINT ["openhands", "--help"]

FROM packages AS openmanus
ADD --checksum=sha256:b74afdfadb4eb33343425205a72054e7c37c0663b9c5106e793fd2e250aa42dc https://codeload.github.com/FoundationAgents/OpenManus/tar.gz/3309bf4e416fb1c74b008f3e86494439a31bad53 /tmp/source.tar.gz
RUN mkdir /opt/worker && tar -xzf /tmp/source.tar.gz -C /opt/worker --strip-components=1 \
    && rm /tmp/source.tar.gz
WORKDIR /opt/worker
ENV HOME=/tmp
USER 65532:65532
ENTRYPOINT ["python", "-B", "-c", "import ast; from pathlib import Path; source = Path('app/agent/manus.py'); tree = ast.parse(source.read_text()); assert any(isinstance(n, ast.ClassDef) and n.name == 'Manus' for n in tree.body); print('Manus class found; initialization requires configured runtime')"]

FROM packages AS agent-reach
ADD --checksum=sha256:fde315ff6c5b44d3c877248db80f6a8a53a388c6e63736e5fcb55b53e0bac988 https://codeload.github.com/Panniantong/Agent-Reach/tar.gz/8d9ecc1f5521fe7d223cde782aaa4005695e2671 /tmp/source.tar.gz
RUN mkdir /opt/worker && tar -xzf /tmp/source.tar.gz -C /opt/worker --strip-components=1 \
    && rm /tmp/source.tar.gz
WORKDIR /opt/worker
ENV HOME=/tmp
USER 65532:65532
ENTRYPOINT ["python", "-B", "-c", "from agent_reach.cli import main; main()", "--help"]
