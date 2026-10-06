import importlib.machinery
import importlib.util
import os
from pathlib import Path

root = Path(__file__).resolve().parent
os.environ["MEMORY_DIR"] = str(root / "memory")
loader = importlib.machinery.SourceFileLoader("optmem", str(root / "memo"))
spec = importlib.util.spec_from_loader(loader.name, loader)
module = importlib.util.module_from_spec(spec)
loader.exec_module(module)
module.ME = "bun run memo"
module.main()
