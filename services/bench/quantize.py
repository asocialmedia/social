import hashlib
import pathlib
import sys

from onnxruntime.quantization import QuantType, quantize_dynamic

source = pathlib.Path(__file__).resolve().parents[1] / "classifier/model.onnx"
digest = hashlib.sha256(source.read_bytes()).hexdigest()
if digest != "8c28c49d9075f3ad15ebdc2961f02d5b3f99be944815b848b49c9f0e6f3fb689":
    raise ValueError("Unexpected reference model")
target = pathlib.Path(sys.argv[1])
if target.exists() or target.is_symlink():
    raise ValueError("Use a fresh output path")
quantize_dynamic(
    source,
    target,
    weight_type=QuantType.QInt8,
    op_types_to_quantize=["MatMul", "Gemm"],
    per_channel=True,
)
