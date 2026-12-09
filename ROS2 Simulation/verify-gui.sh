#!/usr/bin/env bash
set -eo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
source /opt/ros/humble/setup.bash
source ws/install/local_setup.bash
set -u

share=$(ros2 pkg prefix --share mehmaan_phase0)
export IGN_GAZEBO_RESOURCE_PATH="$share/models${IGN_GAZEBO_RESOURCE_PATH:+:$IGN_GAZEBO_RESOURCE_PATH}"
export IGN_PARTITION="mehmaan-phase0-gui-$(id -u)-$$"
printf '$ glxinfo -B\n'
glxinfo -B

# Use the desktop's XWayland display and keep Gazebo preferences and logs isolated.
gui_home=$(mktemp -d)
trap 'rm -rf -- "$gui_home"' EXIT
export XAUTHORITY="${XAUTHORITY:-$HOME/.Xauthority}"
export HOME="$gui_home"
export QT_QPA_PLATFORM=xcb
printf '\n$ timeout -k 5s -s INT 15s ign gazebo -r -v 4 %q\n' "$share/worlds/smoke.sdf"
status=0
timeout -k 5s -s INT 15s ign gazebo -r -v 4 "$share/worlds/smoke.sdf" || status=$?
printf 'GUI process exit=%s (124 means the time limit stopped it)\n' "$status"

mapfile -t ogre_logs < <(find "$gui_home" -iname 'ogre*.log' -type f)
if (("${#ogre_logs[@]}" == 0)); then
  printf 'Gazebo did not create an Ogre renderer log.\n' >&2
  exit 1
fi
for log in "${ogre_logs[@]}"; do
  printf '\n=== %s ===\n' "${log##*/}"
  grep -Ei 'GL_VENDOR|GL_RENDERER|GL_VERSION|RENDER SYSTEM|Rendering Device|llvmpipe|softpipe|exception|error' "$log" || true
done
if [[ $status != 124 && $status != 0 ]]; then exit "$status"; fi
grep -Eiq 'GL_RENDERER|Rendering Device' "${ogre_logs[@]}"
