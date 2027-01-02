#!/usr/bin/env bash
# Install Node.js, PostgreSQL, and start Myat Kaung Accounting on Ubuntu/Fedora.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ "${EUID}" -eq 0 ]]; then
  echo "root အဖြစ် မလုပ်ပါနှင့်။ သာမန် user အဖြစ် ပြန် run ပါ။"
  exit 1
fi

need_cmd() {
  command -v "$1" >/dev/null 2>&1
}

os_id=""
variant_id=""
if [[ -f /etc/os-release ]]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  os_id="${ID:-}"
  variant_id="${VARIANT_ID:-}"
fi

in_toolbox=0
if [[ -f /run/.containerenv ]] || [[ -n "${TOOLBOX_PATH:-}" ]] || [[ -n "${DISTROBOX_ENTER_PATH:-}" ]]; then
  in_toolbox=1
fi

is_silverblue=0
if [[ -f /run/ostree-booted ]] || [[ "$variant_id" == "silverblue" ]]; then
  is_silverblue=1
fi

node_ok() {
  need_cmd node || return 1
  local version major minor
  version="$(node -v | tr -d 'v')"
  major="${version%%.*}"
  minor="$(echo "$version" | cut -d. -f2)"
  if (( major > 24 )); then return 0; fi
  if (( major == 24 )); then return 0; fi
  if (( major == 22 && minor >= 12 )); then return 0; fi
  if (( major == 20 && minor >= 19 )); then return 0; fi
  return 1
}

port_open() {
  local port="$1"
  if need_cmd ss; then
    ss -ltn | grep -q ":${port} "
  elif need_cmd pg_isready; then
    pg_isready -h 127.0.0.1 -p "$port" >/dev/null 2>&1
  else
    timeout 2 bash -c "echo >/dev/tcp/127.0.0.1/${port}" >/dev/null 2>&1
  fi
}

install_node_ubuntu() {
  if node_ok; then
    echo "Node $(node -v) ရပြီးသား။"
    return
  fi
  echo "Ubuntu မှာ Node 22 တပ်နေသည်။ ပါလာသော Node 18 ကို မသုံးပါ။"
  sudo apt-get update
  sudo apt-get install -y curl ca-certificates gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
}

install_postgres_ubuntu() {
  sudo apt-get update
  sudo apt-get install -y postgresql postgresql-contrib postgresql-client unzip
  sudo systemctl enable --now postgresql
}

install_fedora_packages() {
  sudo dnf install -y nodejs npm postgresql postgresql-contrib unzip
  if [[ "$in_toolbox" -eq 0 ]]; then
    sudo dnf install -y postgresql-server
    if [[ ! -f /var/lib/pgsql/data/PG_VERSION ]]; then
      sudo postgresql-setup --initdb
    fi
    sudo systemctl enable --now postgresql
  fi
}

start_silverblue_postgres() {
  if ! need_cmd podman; then
    echo "Silverblue မှာ podman မတွေ့ပါ။"
    exit 1
  fi
  if port_open 5432; then
    echo "PostgreSQL သည် 5432 မှာ ရှိပြီးသား။"
    return
  fi
  local password=""
  echo "Silverblue အတွက် Podman PostgreSQL စကားဝှက် ရိုက်ပါ။"
  read -r -s -p "PostgreSQL password: " password
  echo
  if [[ -z "$password" ]]; then
    echo "စကားဝှက် လိုသည်။"
    exit 1
  fi
  podman volume create myat-kaung-pgdata >/dev/null
  if podman container exists myat-kaung-pg >/dev/null 2>&1; then
    podman start myat-kaung-pg >/dev/null
  else
    # "-e NAME" without a value takes it from the environment, not from the command line.
    POSTGRES_PASSWORD="$password" podman run -d --name myat-kaung-pg \
      -e POSTGRES_USER=postgres \
      -e POSTGRES_PASSWORD \
      -e POSTGRES_DB=myat_kaung \
      -p 127.0.0.1:5432:5432 \
      -v myat-kaung-pgdata:/var/lib/postgresql/data \
      docker.io/library/postgres:16 >/dev/null
  fi
  echo "PostgreSQL container စောင့်နေသည်..."
  for _ in $(seq 1 30); do
    if port_open 5432; then
      echo "PostgreSQL container အဆင်သင့်ဖြစ်ပြီ။"
      return
    fi
    sleep 1
  done
  echo "PostgreSQL container မတက်ပါ။ podman logs myat-kaung-pg ကို ကြည့်ပါ။"
  exit 1
}

set_postgres_password_and_hba() {
  if [[ "$is_silverblue" -eq 1 && "$in_toolbox" -eq 0 ]]; then
    return
  fi
  if [[ "$in_toolbox" -eq 1 ]] && port_open 5432; then
    echo "Toolbox ထဲကနေ host/container PostgreSQL ကို သုံးမည်။ စကားဝှက်ကို setup မှာ ရိုက်ပါ။"
    return
  fi
  if ! port_open 5432; then
    echo "PostgreSQL သည် 127.0.0.1:5432 မှာ မဖွင့်သေးပါ။"
    exit 1
  fi

  local password=""
  echo "postgres user အတွက် စကားဝှက် ထားပါ။ နောက် setup မှာ ဒီစကားဝှက်ကိုပဲ ရိုက်ရမည်။"
  read -r -s -p "PostgreSQL password: " password
  echo
  if [[ -z "$password" ]]; then
    echo "စကားဝှက် လိုသည်။"
    exit 1
  fi
  local escaped="${password//\'/\'\'}"
  # printf is built into bash, so the password never appears in the process list.
  printf "ALTER USER postgres PASSWORD '%s';\n" "$escaped" | sudo -u postgres psql -v ON_ERROR_STOP=1 >/dev/null

  local hba
  hba="$(sudo -u postgres psql -tAc "SHOW hba_file;" | tr -d '[:space:]')"
  if [[ -n "$hba" && -f "$hba" ]]; then
    sudo cp "$hba" "${hba}.myat-kaung.bak"
    sudo sed -i -E 's#^(host[[:space:]]+all[[:space:]]+all[[:space:]]+127\.0\.0\.1/32[[:space:]]+)(ident|peer)#\1scram-sha-256#' "$hba"
    sudo sed -i -E 's#^(host[[:space:]]+all[[:space:]]+all[[:space:]]+::1/128[[:space:]]+)(ident|peer)#\1scram-sha-256#' "$hba"
    if need_cmd systemctl; then
      sudo systemctl reload postgresql || sudo systemctl reload postgresql-16 || true
    fi
  fi
}

echo "မြတ်ကောင်း စာရင်း — Linux တပ်ဆင်ခြင်း"
echo "ဖိုလ်ဒါ: $ROOT"

if [[ "$is_silverblue" -eq 1 && "$in_toolbox" -eq 0 ]]; then
  echo "Fedora Silverblue တွေ့သည်။ Host မှာ PostgreSQL container ဖွင့်ပြီး Toolbox ထဲ ဝင်ခိုင်းပါမည်။"
  start_silverblue_postgres
  echo
  echo "အခု ဒီ command တွေ ဆက်လုပ်ပါ —"
  echo "  toolbox enter"
  echo "  cd \"$ROOT\""
  echo "  ./scripts/install-linux.sh"
  exit 0
fi

case "$os_id" in
  ubuntu|debian)
    install_node_ubuntu
    install_postgres_ubuntu
    ;;
  fedora)
    install_fedora_packages
    ;;
  *)
    echo "ဒီ script သည် Ubuntu နှင့် Fedora အတွက် ဖြစ်သည်။ လက်ရှိ OS: ${os_id:-unknown}"
    echo "Node 22 နှင့် PostgreSQL ကို ကိုယ်တိုင် တပ်ပြီး npm run setup လုပ်ပါ။"
    ;;
esac

if ! node_ok; then
  echo "Node ဗားရှင်း မလုံလောက်ပါ။ လက်ရှိ: $(node -v 2>/dev/null || echo 'မရှိ')"
  echo "Node 20.19+၊ 22.12+ သို့မဟုတ် 24+ လိုသည်။"
  exit 1
fi

if ! need_cmd npm; then
  echo "npm မတွေ့ပါ။"
  exit 1
fi

if ! port_open 5432; then
  echo "PostgreSQL သည် 127.0.0.1:5432 မှာ နားမထောင်ပါ။"
  exit 1
fi

set_postgres_password_and_hba

echo
echo "Setup စပါမည်။ PostgreSQL user [postgres] နှင့် စကားဝှက် ရိုက်ပါ။"
echo "ပြီးရင် browser မှာ http://localhost:5173 ဖွင့်ပါ။"
exec npm run setup
