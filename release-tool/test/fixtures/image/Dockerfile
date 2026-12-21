# A tiny image for the self-test of the image workflows: answers on /health.
FROM busybox:1.37
ARG VERSION=dev
RUN mkdir -p /www && echo "$VERSION" > /www/health
EXPOSE 8080
CMD ["httpd", "-f", "-p", "8080", "-h", "/www"]
