.DEFAULT_GOAL := help
SHELL := /usr/bin/env bash
PORT ?= 4317

C_SECTION := \033[1;33m
C_TARGET  := \033[36m
C_OK      := \033[32m
C_WARN    := \033[33m
C_ERR     := \033[31m
C_RESET   := \033[0m

# ─── Install ────────────────────────────────────────────────────────────────

install: ## Install JS dependencies and the Python transcription environment
	@bun install --frozen-lockfile
	@scripts/install-whisper.sh
	@printf "$(C_OK)[make] installed$(C_RESET)\n"

# ─── Run ────────────────────────────────────────────────────────────────────

dev: ## Start the app on http://127.0.0.1:4317 (PORT=n to change) here, logs in this terminal, Ctrl-C stops
	@if lsof -nP -tiTCP:$(PORT) -sTCP:LISTEN >/dev/null 2>&1; then \
	  printf "$(C_WARN)[make] port $(PORT) already in use: make stop or make restart$(C_RESET)\n"; exit 1; \
	fi
	@if [ ! -d node_modules ] || [ ! -x .venv/bin/python ]; then \
	  printf "$(C_ERR)[make] not installed: run make install$(C_RESET)\n"; exit 1; \
	fi
	@printf "$(C_OK)[make] videorecap on http://127.0.0.1:$(PORT) (Ctrl-C stops)$(C_RESET)\n"
	@VIDEORECAP_DEV=1 LOG_PRETTY=1 PORT=$(PORT) exec bun --watch src/server.ts

stop: ## Stop the app started by make dev, from any terminal
	@pids=""; \
	for pid in $$(lsof -nP -tiTCP:$(PORT) -sTCP:LISTEN 2>/dev/null); do \
	  dir=$$(lsof -a -p "$$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'); \
	  if [ "$$dir" = "$(CURDIR)" ]; then pids="$$pids $$pid"; fi; \
	done; \
	if [ -z "$$pids" ]; then \
	  printf "$(C_WARN)[make] nothing from this repo listens on port $(PORT)$(C_RESET)\n"; exit 0; \
	fi; \
	kill $$pids; \
	for i in 1 2 3 4 5 6 7 8 9 10; do \
	  if ! lsof -nP -tiTCP:$(PORT) -sTCP:LISTEN >/dev/null 2>&1; then \
	    printf "$(C_OK)[make] stopped (pid$$pids)$(C_RESET)\n"; exit 0; \
	  fi; \
	  sleep 0.5; \
	done; \
	printf "$(C_ERR)[make] port $(PORT) still in use after 5 s (pid$$pids)$(C_RESET)\n"; exit 1

restart: ## Stop the app, then start it again in this terminal
	@$(MAKE) --no-print-directory stop
	@$(MAKE) --no-print-directory dev

doctor: ## Check ffmpeg, yt-dlp, GPU, Python worker and the engine
	@bun src/cli.ts doctor

# ─── Check ──────────────────────────────────────────────────────────────────

typecheck: ## Type-check the TypeScript sources and tests
	@bun run typecheck

lint: ## Lint and format-check with Biome
	@bun run lint

test: ## Run the backend tests (bun test)
	@bun test

check: typecheck lint test ## Run typecheck, lint and tests
	@printf "$(C_OK)[make] all checks passed$(C_RESET)\n"

# ─── Help ───────────────────────────────────────────────────────────────────

help: ## List targets by section
	@awk 'BEGIN { FS = ":.*## " } \
	  /^# ─── / { s = $$0; sub(/^# ─── /, "", s); sub(/ ─+$$/, "", s); printf "\n$(C_SECTION)%s$(C_RESET)\n", s; next } \
	  /^[a-zA-Z_-]+:.*## / { printf "  $(C_TARGET)%-10s$(C_RESET) %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

.PHONY: install dev stop restart doctor typecheck lint test check help
