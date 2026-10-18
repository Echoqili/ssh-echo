FROM alpine:3.21
RUN apk add --no-cache openssh-server && \
    adduser -D -s /bin/sh acceptance && mkdir -p /run/sshd
COPY sshd_config /etc/ssh/sshd_config
COPY start.sh /start.sh
RUN chmod 755 /start.sh
EXPOSE 22
ENTRYPOINT ["/bin/sh", "/start.sh"]
