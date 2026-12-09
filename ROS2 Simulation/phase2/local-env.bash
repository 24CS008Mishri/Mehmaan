source "$(dirname -- "${BASH_SOURCE[0]}")/ros-env.bash" || return 1
export MEHMAAN_SIMULATION=ros102 PAL_ACCESS_MODE=demo PAL_MODE=demo PAL_DATABASE_URL=''
export PAL_DB_PATH="$(cd "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/.runtime/pal.sqlite"
