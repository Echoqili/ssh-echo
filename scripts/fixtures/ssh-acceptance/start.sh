#!/bin/sh
set -eu
ssh-keygen -q -t ed25519 -N '' -f /etc/ssh/ssh_host_ed25519_key
printf '%s' "$SSH_ECHO_FIXTURE_TOKEN" > /dev/shm/.ssh-echo-enospc-fixture
exec /usr/sbin/sshd -D -e -f /etc/ssh/sshd_config
