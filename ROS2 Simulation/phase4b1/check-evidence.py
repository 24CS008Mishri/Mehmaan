"""Check completed Room 108 encounter logs. Run after the Gazebo launch."""
import argparse
import ast
import json
import math
import re
import runpy
from pathlib import Path


def cross_section(samples):
    for (_, x, y, *_), (_, next_x, next_y, *_) in zip(samples, samples[1:]):
        if x < 8 <= next_x and y > 6:
            return y + (8 - x) * (next_y - y) / (next_x - x)
    raise ValueError("No outbound traversal of the gallery cross-section")


def sampled_static_gap(samples):
    root = Path(__file__).resolve().parents[1] / 'ws/src/mehmaan_hotel'
    layout = json.loads((root / 'config/ground-floor.json').read_text())
    scene = runpy.run_path(str(root / 'launch/scene.py'))
    rectangles = list(layout['fixtures'].values())
    _, walls = scene['corridor_geometry'](layout)
    for (ax, ay), (bx, by) in walls:
        length = math.dist((ax, ay), (bx, by))
        dx, dy = (bx-ax)/length, (by-ay)/length
        # Fortress extends plaster .09 m beyond the ends and .18 m outward.
        corners = [(x + side*dy, y - side*dx)
                   for x, y in [(ax-.09*dx, ay-.09*dy), (bx+.09*dx, by+.09*dy)]
                   for side in (0., .18)]
        rectangles.append((min(x for x,y in corners), min(y for x,y in corners),
                           max(x for x,y in corners), max(y for x,y in corners)))
    return min(math.hypot(max(left-x, x-right, 0), max(bottom-y, y-top, 0))
               for _, x, y, *_ in samples for left, bottom, right, top in rectangles) - math.hypot(.18,.158)


def verify(kind, path):
    lines = path.read_text().splitlines()
    events = [json.loads(line) for line in lines if line.startswith('{')]
    mission, = {line.split()[1] for line in lines if line.startswith('GROUND_TRUTH ')}
    run = [event for event in events if event.get('mission_id') == mission]
    assert any(event['event'] == 'mission_complete' for event in run)
    assert {'loading', 'room108', 'dock'} <= {
        event['target'] for event in run if event['event'] == 'nav2_result' and event['status'] == 4}
    goals = {}
    for line in lines:
        if line.startswith('GROUND_TRUTH ' + mission):
            _, _, target, position, heading = line.split()
            goals[target] = [float(field.split('=')[1]) for field in (position, heading)]
    for goal in ('room108', 'dock'):
        x, yaw = goals[goal]
        assert x <= .15 and yaw <= .16, goals
    samples = ast.literal_eval(next(line[7:] for line in lines if line.startswith('MOTION ')))
    contacts = next(line for line in lines if line.startswith('CONTACTS messages '))
    msgs, floor, actor = map(int, re.findall(r'\d+', contacts))
    assert msgs > 0 and floor > 0 and actor == 0, contacts
    metrics = dict(mission=mission, door=goals['room108'], dock=goals['dock'],
                   gallery_y=cross_section(samples), floor_contacts=floor, actor_contacts=actor,
                   sampled_static_gap_m=round(sampled_static_gap(samples), 4))
    if kind in ('crossing', 'cart', 'block'):
        encounter = next(line.split() for line in lines if line.startswith('ENCOUNTER ' + kind))
        hits = int(encounter[encounter.index('hit_count') + 1])
        gap = float(encounter[encounter.index('clearance_lower_bound') + 1])
        assert hits > 0 and gap > 0, encounter
        metrics.update(hits=hits, clearance_m=round(gap, 4), tight=gap < .15)
    if kind == 'crossing':
        start = None
        hold = 0.
        for t, x, y, v, w in samples:
            if 6.7 < x < 8 and y > 6 and abs(v) < .01 and abs(w) < .03:
                if start is None or math.dist((x,y), start[1:]) > .012:
                    start = (t, x, y)
                hold = max(hold, t-start[0])
            else:
                start = None
        assert hold >= .5, hold
        metrics['yield_wall_s'] = round(hold, 2)
    elif kind == 'block':
        assert any(e['event'] == 'recovery_required' for e in run)
        assert f'SERVICE retry {mission}' in lines
    elif kind == 'stale':
        assert any(line.startswith('STALE verified ') for line in lines)
        assert any(line.startswith('HOLD duration_wall_s=2.0') for line in lines)
    return metrics


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    kinds = ('clear', 'crossing', 'cart', 'block', 'stale')
    for kind in kinds:
        parser.add_argument('--' + kind, type=Path, required=True)
    args = parser.parse_args()
    results = {kind: verify(kind, getattr(args, kind)) for kind in kinds}
    detour = results['cart']['gallery_y'] - results['clear']['gallery_y']
    assert detour > .15, detour
    print(json.dumps({'scenarios': results, 'cart_detour_m': round(detour, 4)}, indent=2))
