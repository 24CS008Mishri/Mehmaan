"""One launch for Fortress, the bridge, localization, Nav2, and the ground-floor controller."""

import os
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory

from ament_index_python.packages import get_package_prefix, get_package_share_directory
from launch import LaunchDescription
from launch.actions import DeclareLaunchArgument, ExecuteProcess, OpaqueFunction
from launch.substitutions import LaunchConfiguration
from launch_ros.actions import Node
import yaml


def bring_up(context):
    share = Path(get_package_share_directory("mehmaan_hotel"))
    layout_path = Path(LaunchConfiguration("layout").perform(context))
    layout = yaml.safe_load(layout_path.read_text())
    phase0_model = Path(get_package_share_directory("mehmaan_phase0")) / "models/phase0_robot/model.sdf"
    temporary = TemporaryDirectory(prefix="mehmaan-hotel-")
    # Keep generated assets alive through shutdown, then remove only this launch's files.
    launch_cleanup = OpaqueFunction(function=lambda _context: temporary.cleanup())
    from launch.actions import RegisterEventHandler
    from launch.event_handlers import OnShutdown
    cleanup = RegisterEventHandler(OnShutdown(on_shutdown=[launch_cleanup]))
    directory = Path(temporary.name)
    number = int(LaunchConfiguration("robot").perform(context))
    if number not in (0,1,2,3):
        raise ValueError("robot must be 1, 2 or 3 (0 enables the original standalone launch)")
    prefix = f"/robot_{number}" if number else ""
    if number > 1:
        upper = yaml.safe_load((share/"config/upper-gallery.json").read_text())
        layout.update(upper, upper=True, world=f"hotel_floor_{number}")
        layout["rooms"] = {str(number)+suffix: row for suffix,row in upper["rooms"].items()}
        layout_path = directory/"layout.yaml"
        layout_path.write_text(yaml.safe_dump(layout))
    channels = ["/hotel/" + key for key in ("mission","mission_state","cmd_vel","nav_cmd_vel",
                "encounter","scan_raw","wheel_odom","lid_target","lid_joints")]
    remaps = [(topic,prefix+topic) for topic in channels+["/scan"] if prefix]
    density=os.environ.get("MEHMAAN_ACTIVITY","standard") if number else "off"
    if density not in ("off","quiet","standard"): raise ValueError("MEHMAAN_ACTIVITY must be off, quiet or standard")
    if density!="off":
        layout["activity"]=density
        layout["activity_plugin"]=str(Path(get_package_prefix("mehmaan_hotel"))/"lib/libgallery_activity.so")
    world, map_path = runpy.run_path(str(share/"launch/scene.py"))["generate"](layout, phase0_model, directory)
    params = yaml.safe_load((share/"config/nav2.yaml").read_text())
    params["map_server"]["ros__parameters"]["yaml_filename"] = str(map_path)
    params["bt_navigator"]["ros__parameters"]["default_nav_to_pose_bt_xml"] = str(share/"config/navigate.xml")
    params["bt_navigator"]["ros__parameters"]["default_nav_through_poses_bt_xml"] = str(share/"config/navigate.xml")

    def set_clock(branch):
        for key, child in branch.items():
            if key == "ros__parameters":
                child["use_sim_time"] = True
            elif isinstance(child, dict):
                set_clock(child)

    if prefix:
        for key in ("local_costmap", "global_costmap"):
            params[key][key]["ros__parameters"]["obstacle_layer"]["scan"]["topic"] = prefix+"/scan"
    set_clock(params)
    nav_params = directory/"nav2.yaml"
    nav_params.write_text(yaml.safe_dump(params))
    gui = LaunchConfiguration("gui").perform(context).lower() in ("true", "1")
    cmd = ["ign", "gazebo", "-r", "-v", "3"]
    if not gui:
        cmd += ["-s", "--headless-rendering"]
    cmd += [str(world)]
    clock = {"use_sim_time": True}
    bridge = [
        "/clock@rosgraph_msgs/msg/Clock[ignition.msgs.Clock",
        "/hotel/cmd_vel@geometry_msgs/msg/Twist]ignition.msgs.Twist",
        "/hotel/wheel_odom@nav_msgs/msg/Odometry[ignition.msgs.Odometry",
        "/hotel/scan_raw@sensor_msgs/msg/LaserScan[ignition.msgs.LaserScan",
        "/hotel/lid_target@std_msgs/msg/Float64]ignition.msgs.Double",
        "/hotel/lid_joints@sensor_msgs/msg/JointState[ignition.msgs.Model",
    ]
    if density!="off":
        bridge.append("/hotel/encounter@std_msgs/msg/String]ignition.msgs.StringMsg")
        bridge.append("/hotel/people@std_msgs/msg/String[ignition.msgs.StringMsg")
        remaps.append(("/hotel/people",prefix+"/hotel/people"))
    processes = [
        cleanup,
        ExecuteProcess(cmd=cmd, output="screen", additional_env={} if gui else {"DISPLAY": "", "WAYLAND_DISPLAY": ""}),
        Node(package="ros_gz_bridge", executable="parameter_bridge", arguments=bridge, remappings=remaps, parameters=[clock]),
        Node(package="mehmaan_hotel", executable="robot_io.py", remappings=remaps, parameters=[clock]),
        Node(package="mehmaan_hotel", executable="map_localizer.py", remappings=remaps,
             parameters=[clock, {"layout": str(layout_path)}]),
        Node(package="mehmaan_hotel", executable="mission_controller.py", remappings=remaps,
             parameters=[clock, {"layout": str(layout_path)}]),
    ]
    nav = [
        ("nav2_map_server","map_server"),
        ("nav2_controller","controller_server"), ("nav2_planner","planner_server"),
        ("nav2_behaviors","behavior_server"), ("nav2_bt_navigator","bt_navigator"),
    ]
    for package, executable in nav:
        processes.append(Node(package=package, executable=executable, name=executable,
            parameters=[str(nav_params), clock], remappings=[("cmd_vel", prefix+"/hotel/nav_cmd_vel")],
            output="screen"))
    processes.append(Node(package="nav2_lifecycle_manager", executable="lifecycle_manager",
        name="hotel_lifecycle", parameters=[clock, {"autostart": True,
        "node_names": [name for _, name in nav]}], output="screen"))
    return processes


def generate_launch_description():
    share = Path(get_package_share_directory("mehmaan_hotel"))
    return LaunchDescription([
        DeclareLaunchArgument("robot", default_value="0"),
        DeclareLaunchArgument("gui", default_value="false"),
        DeclareLaunchArgument("layout", default_value=str(share/"config/ground-floor.json")),
        OpaqueFunction(function=bring_up),
    ])
