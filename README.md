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
`http://localhost:5173/?api=http://后端地址:8000`。

界面通过 SSE 播放一次真实推理的六个阶段。EEG 波形来自所选 BCICIV 评估
窗口，分类概率、决策、耗时、tile 数和精度策略均由后端执行
`run_one_online_forward()` 后返回。

界面可选择受试者 `a` 至 `g`。基础模型和候选经验库只使用其他六名受试者
的训练窗口；当前受试者的 6 个类别均衡校准窗口用于 Top-K 选择和拒识阈值，
剩余窗口用于测试。
