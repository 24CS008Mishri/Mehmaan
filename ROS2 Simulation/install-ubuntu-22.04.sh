#!/usr/bin/env bash
set -euo pipefail
. /etc/os-release
if [[ $ID != ubuntu || $VERSION_ID != 22.04 ]]; then
  printf 'This installer requires Ubuntu 22.04. Found %s.\n' "$PRETTY_NAME" >&2
  exit 1
fi

# Authenticate on the local terminal before tracing any package commands.
sudo -v
set -x
sudo apt-get update
sudo apt-get install --no-remove -y curl software-properties-common
sudo add-apt-repository --yes --no-update universe

if ! dpkg-query -W -f='${db:Status-Status}' ros2-apt-source 2>/dev/null | grep -qx installed; then
  release_url=$(curl -4 -fsSL --connect-timeout 10 --max-time 45 -o /dev/null -w '%{url_effective}' \
    https://github.com/ros-infrastructure/ros-apt-source/releases/latest)
  version=${release_url##*/}
  download=$(mktemp -d)
  trap 'rm -f -- "$download/ros2-apt-source.deb"; rmdir -- "$download"' EXIT
  curl -4 -fsSL --connect-timeout 10 --max-time 45 -o "$download/ros2-apt-source.deb" \
    "https://github.com/ros-infrastructure/ros-apt-source/releases/download/$version/ros2-apt-source_$version.jammy_all.deb"
  sudo dpkg -i "$download/ros2-apt-source.deb"
fi

sudo apt-get update
# Bring Jammy's systemd/udev dependencies current before installing ROS.
sudo apt-get install --no-remove -y systemd udev
sudo apt-get install --no-remove -y \
  ros-humble-ros-base ros-humble-ros-gz \
  ros-humble-navigation2 ros-humble-nav2-bringup \
  python3-rosdep python3-colcon-common-extensions mesa-utils
if [[ ! -s /etc/ros/rosdep/sources.list.d/20-default.list ]]; then
  sudo rosdep init
fi
rosdep update --rosdistro humble
