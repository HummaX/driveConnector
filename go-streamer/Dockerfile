# Stage 1: Build and test the static Go streaming binary
FROM golang:1.23-alpine AS builder
WORKDIR /src
COPY go.mod ./
COPY main.go main_test.go ./
RUN go vet ./... && go test -v ./... && CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/go-streamer .

# Stage 2: Minimal non-root runtime image
FROM alpine:3.20
RUN adduser -D -u 10001 -H streamer
COPY --from=builder /out/go-streamer /usr/local/bin/go-streamer
USER streamer
EXPOSE 8090
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8090/healthz >/dev/null 2>&1 || exit 1
ENTRYPOINT ["/usr/local/bin/go-streamer"]
