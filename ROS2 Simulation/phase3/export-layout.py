"""Bundle Phase 1 coordinates with the read-only web renderer."""
import argparse
import json
from pathlib import Path
import yaml

root = Path(__file__).resolve().parent
source = yaml.safe_load((root.parent / 'ws/src/mehmaan_hotel/config/layout.yaml').read_text())
text = json.dumps({k: source[k] for k in ('poses', 'floor', 'wall_vertices', 'fixtures')}, indent=2) + '\n'
target = root / 'layout.json'
parser = argparse.ArgumentParser()
parser.add_argument('--check', action='store_true')
if parser.parse_args().check:
    if target.read_text() != text:
        raise SystemExit('Layout changed. Run export-layout.py to refresh the web coordinates.')
else:
    target.write_text(text)
