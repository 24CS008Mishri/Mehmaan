from hashlib import sha256
from hmac import compare_digest, digest
from io import BytesIO
import os
from pathlib import Path
import tempfile
from uuid import UUID

import joblib
import numpy
import scipy
from .datasets import TASKS


def dataset_path(dataset):
    return Path(".mehmaan/training-datasets") / str(UUID(str(dataset))) / "v1.json"


def model_path(task, model, version):
    if task not in TASKS or not isinstance(version, int) or version < 1:
        raise ValueError("Invalid model identity")
    return Path(os.getenv("MEHMAAN_ARTIFACT_ROOT", "brain/artifacts")) / task / str(UUID(str(model))) / f"v{version}" / "artifact.bin"


def shared_key(path):
    if path.name == "v1.json":
        return Path("datasets", path.parent.name, path.name)
    return Path("models", *path.parts[-4:])


def signature(key, value):
    secret = os.getenv("MEHMAAN_ARTIFACT_TRUST_KEY", "").encode()
    if len(secret) < 32:
        raise ValueError("Shared artifacts require an independently configured trust key")
    return digest(secret, key.as_posix().encode() + b"\x00" + sha256(value).digest(), "sha256")


def atomic_write(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    checksum = sha256(data).hexdigest()
    with tempfile.TemporaryDirectory(dir=path.parent) as work:
        temporary = Path(work) / "candidate"
        with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.link(temporary, path)
        except FileExistsError:
            if sha256(path.read_bytes()).hexdigest() != checksum:
                raise ValueError("Immutable artifact already exists with different bytes")
    return checksum


def shared_path(root, key):
    directory = Path(root).resolve()
    target = (directory / key).resolve()
    if not target.is_relative_to(directory):
        raise ValueError("Artifact escapes the shared storage root")
    return target


def publish(path, data):
    shared = os.getenv("MEHMAAN_ARTIFACT_SHARED_ROOT")
    if shared:
        if os.getenv("MEHMAAN_ARTIFACT_SHARED_WRITER") != "1":
            raise ValueError("Shared artifact publication requires a writer")
        key = shared_key(path)
        atomic_write(shared_path(shared, key), signature(key, data) + data)
    return atomic_write(path, data)


def encoded_model(bundle):
    stream = BytesIO()
    joblib.dump(bundle, stream, compress=3)
    return stream.getvalue()


def verified_bytes(path, checksum):
    shared = os.getenv("MEHMAAN_ARTIFACT_SHARED_ROOT")
    if shared:
        key = shared_key(path)
        if len(checksum) != 64 or any(character not in "0123456789abcdef" for character in checksum):
            raise ValueError("Invalid artifact digest")
        cache = Path(os.getenv("MEHMAAN_ARTIFACT_CACHE_ROOT", ".mehmaan/artifact-cache"))
        cached = shared_path(cache, Path(checksum, key))
        try:
            envelope = cached.read_bytes()
            return verify_envelope(key, envelope, checksum)
        except (FileNotFoundError, ValueError):
            envelope = shared_path(shared, key).read_bytes()
            value = verify_envelope(key, envelope, checksum)
            if not cached.exists():
                atomic_write(cached, envelope)
            return value
    else:
        value = path.read_bytes()
    if sha256(value).hexdigest() != checksum:
        raise ValueError("Artifact checksum mismatch")
    return value


def verify_envelope(key, envelope, checksum):
    signed, value = envelope[:32], envelope[32:]
    if not compare_digest(signed, signature(key, value)):
        raise ValueError("Shared artifact lacks a valid publisher signature")
    if sha256(value).hexdigest() != checksum:
        raise ValueError("Artifact checksum mismatch")
    return value


def load_model(row):
    from sklearn import __version__
    versions = {"scikit_learn": __version__, "numpy": numpy.__version__, "scipy": scipy.__version__,
                "joblib": joblib.__version__, "schema": 1}
    if row["serializer"] != "joblib" or any(row["dependency_metadata"].get(key) != value for key, value in versions.items()):
        raise ValueError("Incompatible artifact dependencies")
    root = Path(os.getenv("MEHMAAN_ARTIFACT_ROOT", "brain/artifacts")).resolve()
    path = model_path(row["model_task"], row["model_id"], row["version"]).resolve()
    if not path.is_relative_to(root):
        raise ValueError("Artifact escapes the configured root")
    bundle = joblib.load(BytesIO(verified_bytes(path, row["artifact_checksum"])))
    if bundle.get("task") != row["model_task"] or bundle.get("schema") != versions["schema"]:
        raise ValueError("Artifact does not match the registered feature contract")
    return bundle
