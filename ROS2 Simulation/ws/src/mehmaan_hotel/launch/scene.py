"""Build the Fortress scene and occupancy grid from the same floor layout."""

from pathlib import Path
import json
import math
import xml.etree.ElementTree as ET

import yaml

WALNUT = ".28 .13 .065 1"
BRASS = ".78 .55 .22 1"
INK = ".07 .035 .018 1"
CREAM = ".79 .70 .57 1"


def value(parent, key, data):
    ET.SubElement(parent, key).text = (
        " ".join(map(str, data)) if isinstance(data, (list, tuple)) else str(data)
    )


def plugin(parent, system, name, **settings):
    node = ET.SubElement(parent, "plugin", {
        "filename": f"ignition-gazebo-{system}-system",
        "name": f"ignition::gazebo::systems::{name}",
    })
    for key, data in settings.items():
        value(node, key, data)
    return node


def box(link, name, center, size, color, solid=False, yaw=0):
    for kind in ["visual", "collision"] if solid else ["visual"]:
        node = ET.SubElement(link, kind, name=name if kind == "visual" else name + "_collision")
        value(node, "pose", [*center, 0, 0, yaw])
        value(ET.SubElement(ET.SubElement(node, "geometry"), "box"), "size", size)
        if kind == "visual":
            material = ET.SubElement(node, "material")
            value(material, "ambient", color)
            value(material, "diffuse", color)


CONFIG = Path(__file__).resolve().parents[1] / "config"


def finish(visual, image, roughness=.65):
    material = visual.find("material")
    metal = ET.SubElement(ET.SubElement(material, "pbr"), "metal")
    value(metal, "albedo_map", str(CONFIG / "materials" / image))
    value(metal, "roughness", roughness)
    value(metal, "metalness", 0)


def ornament(link, name, shape, center, size, color):
    box(link, name, center, size, color)
    visual = link[-1]
    geom = visual.find("geometry")
    if shape != "box":
        geom.clear()
        node = ET.SubElement(geom, "ellipsoid" if shape == "sphere" else "cylinder")
        if shape == "sphere":
            value(node, "radii", [v/2 for v in size])
        else:
            value(node, "radius", size[0]/2)
            value(node, "length", size[2])
    return visual


def sign(link, title, x, y, h, width):
    board = ornament(link, title, "box", (x,y,h), (width,.035,width*112/512), "1 1 1 1")
    finish(board, title+".png")


def hospitality(world, layout):
    design = json.loads((CONFIG/"pavilion.json").read_text())
    palette = {key: " ".join([*(str(int(c[i:i+2],16)/255) for i in (1,3,5)), "1"])
               for key,c in design["palette"].items()}
    public = static_group(world, "guest_services")
    if not layout.get("upper"):
        box(public,"dining_marble",(11.97,0,-.055),(13.30,2.66,.11),"1 1 1 1")
        finish(public[-1],"marble.jpg")
        for i,(module,x,y) in enumerate(design["places"]):
            for j,(shape,tone,dx,dy,h,w,d,height) in enumerate(design["modules"][module]):
                v = ornament(public,f"{module}_{i}_{j}",shape,(x+dx,y+dy,h),(w,d,height),palette[tone])
                if tone == "opal": value(v.find("material"),"emissive",".78 .55 .27 1")
        box(public,"gallery_backdrop",(12.04,1.16,1.30),(12.98,.095,2.58),".27 .32 .27 1")
        for i in range(8):
            box(public,f"bronze_reveal_{i}",(5.78+i*1.78,1.09,1.3),(.022,.024,2.55),BRASS)
        for i,x in enumerate((7.2,13.3)):
            box(public,f"mural_frame_{i}",(x,1.07,1.55),(1.58,.06,.95),BRASS)
            box(public,f"estuary_print_{i}",(x,1.027,1.55),(1.52,.016,.89),"1 1 1 1")
            finish(public[-1],"estuary.jpg")
        for title,x,y,h,w in design["signs"]:
            sign(public,title,x,y,h,w)
        for i in range(8):
            a = i*math.pi/4
            x,y,h=-.66+.48*math.cos(a),.69+.21*math.sin(a),2.03+.14*math.sin(a)
            ornament(public,f"lobby_drop_{i}","cylinder",(x,y,(h+2.62)/2),(.011,.011,2.62-h),BRASS)
            lamp=ornament(public,f"alabaster_{i}","sphere",(x,y,h),(.15,.15,.23),CREAM)
            value(lamp.find("material"),"emissive",".7 .49 .26 1")
        sign(public,"Mehmaan",-.64,1.17,1.68,1.55)
        box(public,"limestone_terrace",(6,-5.8,-.12),(25,6.4,.20),CREAM)
        box(public,"pool_coping",(6,-5.85,.018),(15.1,4.48,.055),CREAM)
        box(public,"lap_pool",(6,-5.85,.055),(14.75,4.15,.02),".08 .50 .53 1")
        finish(public[-1],"pool.jpg",.24)
        for i,x in enumerate((-4.5,-2.8,15.,16.55)):
            box(public,f"teak_lounger_{i}",(x,-5.9,.18),(.85,1.92,.25),WALNUT)
            box(public,f"linen_lounger_{i}",(x,-5.9,.34),(.81,1.84,.12),CREAM)
            ornament(public,f"shade_{i}","cylinder",(x,-7.10,1.94),(1.55,1.55,.09),CREAM)
            ornament(public,f"post_{i}","cylinder",(x,-7.10,.98),(.05,.05,1.96),BRASS)
        for i,x in enumerate((-5.6,18.25)):
            for j,(shape,tone,dx,dy,h,w,d,height) in enumerate(design["modules"]["urn"]):
                ornament(public,f"garden_{i}_{j}",shape,(x+dx,-5+dy,h*1.8),(w*1.8,d*1.8,height*1.8),palette[tone])
        for i in range(9):
            x=5.63+i*1.54
            box(public,f"window_post_{i}",(x,-1.36,1.3),(.06,.10,2.60),BRASS)
            box(public,f"glass_{i}",(x+.75,-1.36,1.3),(1.44,.025,2.42),".45 .65 .67 .22")
            value(public[-1],"transparency",.76)
    dx,dy,_=layout["poses"]["dock"]
    for i,side in enumerate((-1,1)):
        box(public,f"station_fin_{i}",(dx-.62,dy+side*.26,.30),(.18,.025,.60),BRASS)
    sign(public,["Garden gallery","Copper gallery","Indigo gallery"][int(next(iter(layout["rooms"]))[0])-1],
         dx,dy+.48,1.98,1.02)


def static_group(world, name):
    model = ET.SubElement(world, "model", name=name)
    value(model, "static", "true")
    return ET.SubElement(model, "link", name="structure")


def corridor_geometry(layout):
    """Return floor slabs and directed perimeter segments with the interior on the left."""
    slabs = list(layout["floor"])
    if "rooms" not in layout:
        vertices = layout["wall_vertices"]
        return slabs, list(zip(vertices, vertices[1:] + vertices[:1]))
    for room, row in layout["rooms"].items():
        if room == "102":
            continue  # Historical recess already belongs to the reception floor.
        x, y, yaw = row["door"]
        half = row["recess_width_m"] / 2
        edge = layout["floor"][-1][3 if yaw > 0 else 1]
        slabs.append([x-half, min(edge,y), x+half, max(edge,y)])
    xs = sorted({r[i] for r in slabs for i in (0,2)})
    ys = sorted({r[i] for r in slabs for i in (1,3)})
    edges = set()
    for a,b in zip(xs,xs[1:]):
        for c,d in zip(ys,ys[1:]):
            if not any(x1 <= a and b <= x2 and y1 <= c and d <= y2 for x1,y1,x2,y2 in slabs):
                continue
            corners = [(a,c),(b,c),(b,d),(a,d)]
            for u,v in zip(corners,corners[1:]+corners[:1]):
                if (v,u) in edges: edges.remove((v,u))
                else: edges.add((u,v))
    # Merge collinear tiles so each contiguous wall has one collision surface.
    onward = dict(edges)
    segments = []
    while onward:
        start = next(iter(onward))
        polygon = [start]
        nxt = onward.pop(start)
        while nxt != start:
            polygon.append(nxt)
            nxt = onward.pop(nxt)
        turns = [p for i,p in enumerate(polygon)
                 if polygon[i-1][0] != polygon[(i+1)%len(polygon)][0]
                 and polygon[i-1][1] != polygon[(i+1)%len(polygon)][1]]
        segments.extend(zip(turns,turns[1:]+turns[:1]))
    return slabs, segments


def shell(world, layout):
    slabs, segments = corridor_geometry(layout)
    floor = static_group(world, "stone_floor")
    for i, (xmin, ymin, xmax, ymax) in enumerate(slabs):
        box(floor, f"slab_{i}", ((xmin+xmax)/2, (ymin+ymax)/2, -.055),
            (xmax-xmin, ymax-ymin, .11), ".43 .36 .29 1", True)
    if layout.get("upper"):
        box(floor, "gallery_runner", (6.65,6.8,.001), (23.4,.78,.002), ".18 .23 .24 1")
    else:
        box(floor, "runner_east", (1.55, 0, .001), (6.65, .8, .002), ".18 .23 .24 1")
        box(floor, "runner_north", (3.95, 2.26, .001), (.8, 3.72, .002), ".18 .23 .24 1")
    for i, ((ax, ay), (bx, by)) in enumerate(segments):
        wall = static_group(world, f"wall_module_{i:02d}")
        length = math.hypot(bx-ax, by-ay)
        yaw = math.atan2(by-ay, bx-ax)
        x, y = (ax+bx)/2, (ay+by)/2
        nx, ny = math.sin(yaw), -math.cos(yaw)
        box(wall, "plaster", (x+.09*nx, y+.09*ny, 1.30),
            (length+.18, .18, 2.6), CREAM, True, yaw)
        box(wall, "walnut_wainscot", (x, y, .83), (length, .015, .76), WALNUT, yaw=yaw)
        finish(wall[-1],"walnut.jpg")
        box(wall, "brass_cap", (x, y, 1.23), (length, .02, .028), BRASS, yaw=yaw)


def guest_wings(world, layout):
    """Furnish the private spaces behind the navigable upper gallery."""
    for room, row in layout["rooms"].items():
        left, right = row["bay"]
        x = (left+right)/2
        side = 1 if row["door"][2] > 0 else -1
        y = layout["gallery_y"] + side*3.2
        if room == "102": side = -1
        width = right-left
        suite = static_group(world, "suite_" + room)
        box(suite,"stone", (x,y,-.055), (width,4.6,.11), CREAM)
        box(suite,"outer_wall", (x,y+side*2.26,.9), (width,.08,1.8), CREAM)
        box(suite,"partition", (left+.04,y,.67), (.08,4.6,1.34), CREAM)
        for k in range(6):
            box(suite,f"curtain_{k}",(left+.16+.085*k,y+side*2.12,1.21),(.09,.10,1.62),".68 .58 .44 1" if k%2 else CREAM)
        box(suite,"washstand",(right-.47,y-side*.72,.43),(.72,.42,.76),WALNUT)
        ornament(suite,"basin","sphere",(right-.47,y-side*.72,.84),(.49,.32,.14),CREAM)
        box(suite,"bath_screen",(right-.91,y-side*.83,.86),(.04,1.08,1.72),".44 .62 .62 .40")
        value(suite[-1],"transparency",.5)
        box(suite,"headboard", (x,y+side*1.9,.69), (2.15,.09,1.38), WALNUT)
        box(suite,"bed", (x,y+side*.9,.23), (1.8,2.05,.46), WALNUT)
        box(suite,"linen", (x,y+side*.9,.52), (1.78,2.04,.15), ".88 .84 .74 1")
        accent = { "1":".17 .35 .32 1","2":".54 .29 .19 1","3":".22 .33 .45 1"}[room[0]]
        box(suite,"runner", (x,y+side*.19,.61), (1.79,.44,.04), accent)
        for offset in (-.44,.44):
            box(suite,"pillow_"+str(offset), (x+offset,y+side*1.55,.65),
                (.72,.43,.14), ".94 .90 .79 1")
        box(suite,"window", (x,y+side*2.20,1.12), (width-.68,.05,1.08), ".30 .47 .48 1")
        box(suite,"window_mullion", (x,y+side*2.15,1.12), (.05,.05,1.10), BRASS)


def furnishings(world, layout):
    reception = static_group(world, "reception_and_loading")
    if not layout.get("upper"):
        box(reception, "countertop", (-.66, 1.0, .91), (1.71, .36, .055), ".25 .26 .23 1")
        box(reception, "counter_inlay", (-.66, .853, .58), (1.47, .025, .045), BRASS)
        for index in range(11):
            box(reception, f"walnut_rib_{index}", (-1.36+index*.14, .852, .27),
                (.026, .034, .42), ".38 .20 .105 1")
    for name, (xmin, ymin, xmax, ymax) in layout["fixtures"].items():
        height = .9 if name == "reception_counter" else 2.30
        box(reception, name, ((xmin+xmax)/2,(ymin+ymax)/2,height/2),
            (xmax-xmin,ymax-ymin,height), WALNUT, True)
    pads = [("dock", ".72 .52 .26 1"), ("loading", ".36 .47 .45 1"),
                        ("room102", ".53 .43 .32 1")]
    if "housekeeping" in layout["poses"]:
        pads.insert(2, ("housekeeping", ".66 .49 .29 1"))
    for goal, color in pads:
        if goal == "room102" and layout.get("upper"):
            continue
        x, y, yaw = (layout["rooms"]["102"]["handoff"] if goal == "room102" and "rooms" in layout else layout["poses"][goal])
        box(reception, f"{goal}_pad", (x,y,.004), (.60,.52,.006), color, yaw=yaw)
        for index, offset in enumerate((-.25,.25)):
            box(reception, f"{goal}_border_{index}", (x,y+offset,.008), (.60,.018,.004), BRASS)
    dx, dy, _ = layout["poses"]["dock"]
    box(reception, "dock_housing", (dx-.64,dy,.23), (.13,.50,.46), WALNUT)
    box(reception, "charge_indicator", (dx-.565,dy,.31), (.016,.28,.040), ".29 .80 .56 1")

    glyphs = ["111101101101111","010110010010111","111001111100111","111001111001111",
              "101101111001001","111100111001111","111100111101111","111001010010010",
              "111101111101111"]
    for room, spec in layout.get("rooms", {"102":{"door":[6.18,4.10,0.]}}).items():
        x,y,yaw = spec["door"]
        door = static_group(world, "room_" + room + "_portal")
        value(door, "pose", [x,y,0,0,0,yaw])
        box(door, "walnut_door", (-.014,0,1.08), (.028,.94,2.16), WALNUT)
        box(door, "brass_plaque", (-.036,0,1.52), (.012,.47,.22), BRASS)
        box(door, "opal_portal_light", (-.04,.49,1.35), (.025,.024,.78), CREAM)
        value(door[-1].find("material"),"emissive","1 .72 .39 1")
        box(door, "handle", (-.061,-.35,.96), (.08,.15,.035), BRASS)
        for idx, digit in enumerate(room):
            for j, active in enumerate(glyphs[int(digit)]):
                if active == "1":
                    box(door, f"digit_{idx}_{j}", (-.045,.028*(5-idx*4-j%3),1.52+.029*(2-j//3)),
                        (.008,.027,.028), INK)

    lights = [(-.60,0),(1.55,0),(3.96,.0),(3.96,2.15),(4.5,4.1),(5.66,4.2)]
    if layout.get("upper"):
        lights = [(x, 6.8) for x in (-4.,0.,4.,8.,12.,16.)]
    for i, (x,y) in enumerate(lights):
        light = ET.SubElement(world, "light", name=f"warm_downlight_{i}", type="point")
        value(light, "pose", [x,y,2.48,0,0,0])
        value(light, "diffuse", "1 .74 .48 1")
        value(light, "specular", ".24 .16 .09 1")
        attenuation = ET.SubElement(light, "attenuation")
        for tag, setting in {"range":5,"constant":.65,"linear":.32,"quadratic":.12}.items():
            value(attenuation, tag, setting)
        box(reception, f"fixture_{i}", (x,y,2.52), (.24,.24,.05), BRASS)


def robot(world, source, dock):
    model = ET.parse(source).getroot().find("model")
    model.set("name", "delivery_robot")
    value(model, "pose", [dock[0], dock[1], .005, 0, 0, dock[2]])
    world.append(model)
    base = model.find("link[@name='base_link']")
    casing = base.find("visual/geometry")
    casing.clear()
    value(ET.SubElement(casing,"mesh"),"uri",str(CONFIG/"materials/coachwork.dae"))
    for material in base.findall(".//material"):
        material.find("ambient").text = ".84 .85 .81 1"
        material.find("diffuse").text = ".84 .85 .81 1"
    box(base, "bin", (0,0,.105), (.34,.22,.12), ".79 .83 .80 1", True)
    skin = base.find("visual[@name='bin']/geometry")
    skin.clear()
    mesh = ET.SubElement(skin,"mesh")
    value(mesh,"uri",str(CONFIG/"materials/coachwork.dae"))
    value(mesh,"scale",[.944,1.,1.2])
    box(base, "brass_band", (0,0,.139), (.35,.23,.017), BRASS)
    for side in (-1,1):
        box(base,"compartment_seam_"+str(side),(0,side*.111,.096),(.29,.004,.009),INK)
        box(base,"satin_trim_"+str(side),(0,side*.112,.12),(.23,.004,.006),BRASS)
    sign(base,"Mehmaan",0,-.114,.062,.16)
    box(base,"vision_glass",(.179,0,.035),(.008,.142,.035),".03 .04 .045 1")
    # Lidar is centered above the lid and uses the same XY origin as base_link.
    box(base, "lidar_housing", (0,0,.227), (.075,.075,.041), ".11 .12 .13 1")
    sensor = ET.SubElement(base, "sensor", name="laser", type="gpu_lidar")
    value(sensor, "pose", [0,0,.28,0,0,0])
    value(sensor, "topic", "/hotel/scan_raw")
    value(sensor, "update_rate", 12)
    value(sensor, "always_on", "true")
    lidar = ET.SubElement(sensor, "lidar")
    axis = ET.SubElement(ET.SubElement(lidar, "scan"), "horizontal")
    for tag, setting in {"samples":720,"resolution":1,"min_angle":-math.pi,"max_angle":math.pi}.items():
        value(axis, tag, setting)
    distances = ET.SubElement(lidar, "range")
    for tag, setting in {"min":.08,"max":8,"resolution":.01}.items():
        value(distances, tag, setting)
    # A central optical column is inside the scanner's 8 cm minimum range.
    box(base,"scan_column",(0,0,.245),(.055,.055,.18),INK,True)
    box(base,"upper_shell",(0,0,.447),(.35,.252,.26),".86 .87 .83 1",True)
    shell=base.find("visual[@name='upper_shell']/geometry")
    shell.clear()
    mesh=ET.SubElement(shell,"mesh")
    value(mesh,"uri",str(CONFIG/"materials/coachwork.dae"))
    value(mesh,"scale",[.972,1.145,2.6])
    box(base,"bay_floor",(0,0,.585),(.346,.25,.024),INK,True)
    for side in (-1,1):
        box(base,"bay_side"+str(side),(0,side*.122,.728),(.346,.012,.276),".66 .73 .70 1",True)
        box(base,"bay_end"+str(side),(side*.167,0,.728),(.012,.232,.276),".83 .86 .83 1",True)
        box(base,"pass_light"+str(side),(0,side*.13,.568),(.27,.006,.012),".36 .94 .78 1")
    lid = ET.SubElement(model, "link", name="bin_lid")
    value(lid, "pose", [-.16,0,1.011,0,0,0])
    inertia = ET.SubElement(lid, "inertial")
    value(inertia, "pose", [.16,0,0,0,0,0])
    value(inertia, "mass", .20)
    moments = ET.SubElement(inertia, "inertia")
    for key, moment in {"ixx":.00085,"iyy":.0019,"izz":.00275}.items():
        value(moments, key, moment)
    box(lid, "lid", (.16,0,0), (.33,.254,.019), ".74 .66 .48 1", True)
    joint = ET.SubElement(model, "joint", name="lid_hinge", type="revolute")
    value(joint, "parent", "base_link")
    value(joint, "child", "bin_lid")
    axis = ET.SubElement(joint, "axis")
    value(axis, "xyz", "0 -1 0")
    limits = ET.SubElement(axis, "limit")
    value(limits, "lower", -.03)
    value(limits, "upper", 1.45)
    value(limits, "effort", 8)
    value(ET.SubElement(axis, "dynamics"), "damping", .15)
    plugin(model, "joint-position-controller", "JointPositionController",
           joint_name="lid_hinge", topic="/hotel/lid_target", p_gain=16, i_gain=0,
           d_gain=.9, cmd_min=-6, cmd_max=6)
    plugin(model, "joint-state-publisher", "JointStatePublisher",
           joint_name="lid_hinge", topic="/hotel/lid_joints")
    # Instrument every physical link. Wheel / floor contact provides a positive control.
    for link in model.findall("link"):
        for collision in link.findall("collision"):
            name = link.get("name") + "_" + collision.get("name")
            contact = ET.SubElement(link, "sensor", name="contact_" + name, type="contact")
            value(contact, "topic", "/hotel/contact/" + name)
            value(ET.SubElement(contact, "contact"), "collision", collision.get("name"))
    drive = model.find("plugin")
    for key, setting in {"topic":"/hotel/cmd_vel","odom_topic":"/hotel/wheel_odom"}.items():
        drive.find(key).text = setting


def write_map(layout, directory):
    xmin, ymin, _ = layout["map"]["origin"]
    xmax, ymax = layout["map"]["max"]
    res = layout["map"]["resolution"]
    width, height = round((xmax-xmin)/res), round((ymax-ymin)/res)
    slabs, _ = corridor_geometry(layout)
    pixels = bytearray()
    for row in reversed(range(height)):
        y = ymin + (row + .5)*res
        for col in range(width):
            x = xmin + (col + .5)*res
            floor = any(ax < x < bx and ay < y < by for ax, ay, bx, by in slabs)
            fixture = any(ax < x < bx and ay < y < by
                          for ax, ay, bx, by in layout["fixtures"].values())
            pixels.append(254 if floor and not fixture else 0)
    (directory/"hotel.pgm").write_bytes(f"P5\n{width} {height}\n255\n".encode()+pixels)
    map_yaml = directory/"hotel.yaml"
    map_yaml.write_text(yaml.safe_dump(dict(image="hotel.pgm", resolution=res,
        origin=layout["map"]["origin"], negate=0, occupied_thresh=.65, free_thresh=.25)))
    return map_yaml


def add_people(world,layout):
    for cart in (False,True):
        if cart and layout["activity"]=="quiet": continue
        name="service_cart" if cart else "gallery_guest"
        link=static_group(world,name)
        model=world.findall("model")[-1]
        value(model,"pose",[10.4 if cart else 8,7.37 if cart else 6.13,0,0,0,0 if cart else math.pi/2])
        x=-.20 if cart else 0
        for side in (-.09,.09):
            ornament(link,"trousers"+str(side),"cylinder",(x,side,.44),(.14,.14,.86),".10 .14 .15 1")
        ornament(link,"jacket","sphere",(x,0,1.13),(.34,.41,.64),".25 .38 .34 1" if cart else ".51 .30 .23 1")
        ornament(link,"head","sphere",(x,0,1.60),(.23,.24,.29),".59 .39 .28 1")
        if cart:
            box(link,"brass_trolley",(.19,0,.19),(.49,.38,.10),BRASS)
            box(link,"cases",(.19,0,.43),(.41,.34,.40),WALNUT)
            for dx in (0,.37):
                for dy in (-.16,.16): ornament(link,"castor"+str(dx)+str(dy),"sphere",(dx,dy,.084),(.12,.065,.16),INK)
        collision=ET.SubElement(link,"collision",name="occupied")
        value(collision,"pose",[.04 if cart else 0,0,.74,0,0,0])
        value(ET.SubElement(ET.SubElement(collision,"geometry"),"box"),"size",[.82 if cart else .34,.41,1.48])
    ET.SubElement(world,"plugin",filename=layout["activity_plugin"],name="GalleryActivity")


def generate(layout, phase0_model, directory):
    sdf = ET.Element("sdf", version="1.8")
    world = ET.SubElement(sdf, "world", name=layout["world"])
    physics = ET.SubElement(world, "physics", name="hotel_physics", type="ignored")
    value(physics, "max_step_size", .004)
    value(physics, "real_time_factor", 1.0)
    for system, name in [("physics","Physics"),("contact","Contact"),("user-commands","UserCommands"),
                         ("scene-broadcaster","SceneBroadcaster")]:
        plugin(world, system, name)
    plugin(world, "sensors", "Sensors", render_engine="ogre2")
    scene = ET.SubElement(world, "scene")
    value(scene, "ambient", ".37 .31 .25 1")
    value(scene, "background", ".11 .13 .15 1")
    value(scene, "shadows", "false")
    if layout.get("activity"):
        add_people(world,layout)
    shell(world, layout)
    furnishings(world, layout)
    if layout.get("rooms") and "gallery_y" in layout:
        hospitality(world, layout)
        guest_wings(world, layout)
    robot(world, phase0_model, layout["poses"]["dock"])
    world_path = directory/"hotel.sdf"
    ET.indent(sdf)
    ET.ElementTree(sdf).write(world_path, encoding="utf-8", xml_declaration=True)
    return world_path, write_map(layout, directory)
