.DEFAULT_GOAL := help
SHELL := /usr/bin/env bash
PORT ?= 4317
API_PORT ?= 4318
API := apps/api
WEB := apps/web

C_SECTION := \033[1;33m
C_TARGET  := \033[36m
C_OK      := \033[32m
C_WARN    := \033[33m
C_ERR     := \033[31m
C_RESET   := \033[0m

# The Anthropic key lives in .env (ignored by git); uv loads it into the API's environment.
ENV_FILE := $(if $(wildcard .env),--env-file $(CURDIR)/.env)
UVICORN := uv run $(ENV_FILE) uvicorn videorecap.api:create_app --factory --host 127.0.0.1 \
  --port $(API_PORT) --reload --reload-dir src --log-level warning --no-access-log

# ─── Install ────────────────────────────────────────────────────────────────

install: ## Install the UI (Bun) and the API with faster-whisper (uv; CUDA libs on NVIDIA)
	@for cmd in bun uv ffmpeg; do \
	  command -v $$cmd >/dev/null || { printf "$(C_ERR)[make] missing: $$cmd$(C_RESET)\n"; exit 1; }; \
	done
	@bun install --frozen-lockfile
	@if command -v nvidia-smi >/dev/null && nvidia-smi -L >/dev/null 2>&1; then \
	  uv sync --project $(API) --extra cuda; else uv sync --project $(API); fi
	@printf "$(C_OK)[make] installed$(C_RESET)\n"

# ─── Run ────────────────────────────────────────────────────────────────────

dev: ## Start the API and the UI on http://127.0.0.1:4317 here, logs in this terminal, Ctrl-C stops both
	@$(MAKE) --no-print-directory ports-free installed
	@printf "$(C_OK)[make] videorecap on http://127.0.0.1:$(PORT), API on $(API_PORT) (Ctrl-C stops)$(C_RESET)\n"
	@trap 'kill $$api $$web 2>/dev/null; wait' INT TERM EXIT; \
	(cd $(API) && LOG_PRETTY=1 PORT=$(API_PORT) VIDEORECAP_WEB_PORT=$(PORT) exec $(UVICORN)) & api=$$!; \
	(cd $(WEB) && VIDEORECAP_DEV=1 PORT=$(PORT) VIDEORECAP_API_PORT=$(API_PORT) exec bun --watch server.ts) & web=$$!; \
	wait

api: ## Start the Python API alone on port 4318 (API_PORT=n to change), reloads on change
	@$(MAKE) --no-print-directory ports-free installed PORT=
	@cd $(API) && LOG_PRETTY=1 PORT=$(API_PORT) VIDEORECAP_WEB_PORT=$(PORT) exec $(UVICORN)

web: ## Start the UI server alone on port 4317; it forwards /api/* to the API
	@$(MAKE) --no-print-directory ports-free installed API_PORT=
	@cd $(WEB) && VIDEORECAP_DEV=1 PORT=$(PORT) VIDEORECAP_API_PORT=$(API_PORT) exec bun --watch server.ts

stop: ## Stop what make dev, api or web started, from any terminal
	@pids=""; \
	for port in $(PORT) $(API_PORT); do \
	  for pid in $$(lsof -nP -tiTCP:$$port -sTCP:LISTEN 2>/dev/null); do \
	    dir=$$(lsof -a -p "$$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'); \
	    case "$$dir" in "$(CURDIR)"|"$(CURDIR)"/*) pids="$$pids $$pid";; esac; \
	  done; \
	done; \
	if [ -z "$$pids" ]; then \
	  printf "$(C_WARN)[make] nothing from this repo listens on ports $(PORT) or $(API_PORT)$(C_RESET)\n"; exit 0; \
	fi; \
	kill $$pids; \
	for i in 1 2 3 4 5 6 7 8 9 10; do \
	  if ! lsof -nP -tiTCP:$(PORT) -sTCP:LISTEN >/dev/null 2>&1 && \
	     ! lsof -nP -tiTCP:$(API_PORT) -sTCP:LISTEN >/dev/null 2>&1; then \
	    printf "$(C_OK)[make] stopped (pid$$pids)$(C_RESET)\n"; exit 0; \
	  fi; \
	  sleep 0.5; \
	done; \
	printf "$(C_ERR)[make] port $(PORT) or $(API_PORT) still in use after 5 s (pid$$pids)$(C_RESET)\n"; exit 1

restart: ## Stop the app, then start it again in this terminal
	@$(MAKE) --no-print-directory stop
	@$(MAKE) --no-print-directory dev

doctor: ## Check ffmpeg, yt-dlp, GPU, Whisper and the engine
	@uv run --project $(API) $(ENV_FILE) videorecap doctor

ports-free:
	@for port in $(PORT) $(API_PORT); do \
	  if lsof -nP -tiTCP:$$port -sTCP:LISTEN >/dev/null 2>&1; then \
	    printf "$(C_WARN)[make] port $$port already in use: make stop or make restart$(C_RESET)\n"; exit 1; \
	  fi; \
	done

installed:
	@if [ ! -d node_modules ] || [ ! -x $(API)/.venv/bin/python ]; then \
	  printf "$(C_ERR)[make] not installed: run make install$(C_RESET)\n"; exit 1; \
	fi

# ─── Check ──────────────────────────────────────────────────────────────────

typecheck: ## Type-check the UI (tsc) and the API (pyright)
	@cd $(WEB) && bun run typecheck
	@bun x pyright -p $(API)

lint: ## Lint and format-check the UI (Biome) and the API (ruff)
	@bun run lint
	@cd $(API) && uv run ruff check . && uv run ruff format --check .

test: ## Run the API tests (pytest)
	@cd $(API) && uv run pytest -q

check: typecheck lint test ## Run typecheck, lint and tests
	@printf "$(C_OK)[make] all checks passed$(C_RESET)\n"

# ─── Help ───────────────────────────────────────────────────────────────────

help: ## List targets by section
	@awk 'BEGIN { FS = ":.*## " } \
	  /^# ─── / { s = $$0; sub(/^# ─── /, "", s); sub(/ ─+$$/, "", s); printf "\n$(C_SECTION)%s$(C_RESET)\n", s; next } \
	  /^[a-zA-Z_-]+:.*## / { printf "  $(C_TARGET)%-10s$(C_RESET) %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

.PHONY: install dev api web stop restart doctor ports-free installed typecheck lint test check help
