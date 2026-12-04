"""Stand-in for nvidia-smi: prints one GPU line for any supported query."""

import sys

query = next((arg for arg in sys.argv if arg.startswith("--query-gpu=")), "")
if "memory.used" in query:
    print("3123")
else:
    print("NVIDIA GeForce RTX 3050 Laptop GPU, 6144 MiB, 999.99")
