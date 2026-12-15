"""確認 CUDA 版 PyTorch 裝好、看得到顯卡：python tools/check_gpu.py

全部通過會印「GPU 可以用」，結束碼 0；哪一項不對就印出來，結束碼 1。
"""
import sys

try:
    import torch
except ImportError:
    sys.exit("沒有裝 PyTorch：照 README 的步驟裝 CUDA 版")

print("PyTorch", torch.__version__, "，編譯時的 CUDA", torch.version.cuda)
if torch.version.cuda is None:
    sys.exit("裝到的是 CPU 版：pip uninstall torch 之後，用 pytorch.org 給的 CUDA 版指令重裝")
if not torch.cuda.is_available():
    sys.exit("PyTorch 是 CUDA 版但找不到顯卡：先跑 nvidia-smi 確認驅動程式")

print("顯卡：", torch.cuda.get_device_name(0))
# 跑一次 fp16 矩陣乘法（訓練會用混合精度），跟 CPU 的 fp32 結果比
a = torch.randn(512, 512)
b = torch.randn(512, 512)
gpu = (a.cuda().half() @ b.cuda().half()).float().cpu()
err = (gpu - a @ b).abs().max().item()
print(f"fp16 矩陣乘法跟 CPU 的最大差距：{err:.3f}")
if err > 1.0:
    sys.exit("GPU 算出來的數字差太多")
print("GPU 可以用")
