"""Explicitly restore pinned public model assets excluded from the Git repository."""
import argparse
import asyncio
import json

from gen_mstudio.models import MODEL_SPECS, ModelStore
from gen_mstudio.speechcheck import MODEL_FILES, MODEL_FOLDER, MODEL_URL, ensure_model, model_ready


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--install', action='store_true', help='Download missing pinned models and validate SHA-256')
    args = parser.parse_args()
    store = ModelStore({})
    if args.install:
        await store.ensure()
        await ensure_model()
    report = {
        'quality_models': store.status(),
        'speech': {'available': model_ready(), 'folder': str(MODEL_FOLDER), 'url': MODEL_URL, 'files': MODEL_FILES},
        'quality_sources': {name: {'url': spec.url, 'sha256': spec.sha256, 'license': spec.license} for name, spec in MODEL_SPECS.items()},
        'install_requested': args.install,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    asyncio.run(main())
