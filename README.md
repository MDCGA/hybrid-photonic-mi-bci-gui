# Hybrid Photonic MI-BCI GUI

独立于 Python/Docker 后端运行的答辩演示界面，无前端构建依赖。

## 启动

在已有后端 Docker 容器中进入仓库目录，直接启动 Python 服务：

```powershell
python -m pip install -e ".[demo]"
python -m uvicorn demo_api.app:app --host 0.0.0.0 --port 8000
```

容器需要将 `8000` 端口放行或映射到宿主机，例如创建容器时使用
`-p 8000:8000`；不需要构建项目镜像。

然后在宿主机的本目录启动静态文件服务：

```powershell
python -m http.server 5173
```

浏览器打开 `http://localhost:5173`。如后端不在本机，可使用
`http://localhost:5173/?api=http://后端地址:8000`。也可以用
`?dataset=2` 直接打开 BNCI2014_004 数据集。

界面通过 SSE 播放一次真实推理的六个阶段。EEG 波形来自所选数据集的评估
窗口，分类概率、决策、耗时、tile 数和精度策略均由后端执行
`run_one_online_forward()` 后返回。时域图完整显示模型使用的全部 EEG 通道，
其下方叠加显示后端计算的 0-40 Hz Hann 窗 FFT 归一化频谱，通道颜色保持一致。

界面可选择数据集1 `BCICIV_1_asc` 的受试者 `a` 至 `g`，以及数据集2
`BNCI2014_004` 的受试者 `B01` 至 `B09`。数据集1与 single-window example
保持一致，使用 a-g 每位受试者前 120 个窗口池化训练、随后 6 个窗口池化校准；
数据集2使用当前受试者 session 01T-02T 训练、session 03T 校准与测试。
