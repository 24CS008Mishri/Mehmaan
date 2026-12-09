#!/usr/bin/env bash
set -u
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
packages=(
  ros2-apt-source ros-humble-ros-base ros-humble-ros-gz ros-humble-ros-gz-bridge
  ignition-tools libignition-gazebo6 libignition-gazebo6-plugins
  libignition-msgs8 libignition-transport11 ros-humble-rclpy
  ros-humble-navigation2 ros-humble-nav2-bringup
  python3-rosdep python3-colcon-core python3-colcon-common-extensions mesa-utils
)
printf '=== Host ===\n'
date -Is
( . /etc/os-release; printf '%s\n' "$PRETTY_NAME" )
uname -m
dpkg --print-architecture
lscpu | sed -n '/^Model name:/p'
free -h
df -h .
lspci -nnk | sed -n '/VGA compatible controller\|3D controller\|Display controller/,+4p'
printf '\n=== Packages ===\n'
for package in "${packages[@]}"; do
  record=$(dpkg-query -W -f='${db:Status-Status}\t${Version}' "$package" 2>/dev/null) || record=missing
  printf '%s\t%s\n' "$package" "$record"
done
if command -v ign >/dev/null; then ign gazebo --versions; fi
if command -v rosdep >/dev/null; then rosdep --version; fi
printf '\n=== Desktop OpenGL ===\n'
printf 'DISPLAY=%s WAYLAND_DISPLAY=%s LIBGL_ALWAYS_SOFTWARE=%s\n' \
  "${DISPLAY:-}" "${WAYLAND_DISPLAY:-}" "${LIBGL_ALWAYS_SOFTWARE:-}"
if command -v glxinfo >/dev/null; then
  glxinfo -B
else
  printf 'glxinfo unavailable (install mesa-utils).\n'
fi
