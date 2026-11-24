FROM nvcr.io/nvidia/pytorch:25.04-py3@sha256:36c950490fed05b87814bd831929ec7dbdd8282d9c21a2f6691836fbeb6054e2
ENV DEBIAN_FRONTEND=noninteractive NVIDIA_DRIVER_CAPABILITIES=compute,video,utility
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libavcodec-dev libavformat-dev libavutil-dev cmake pkg-config ninja-build && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/forge
COPY CMakeLists.txt *.cpp *.hpp *.cu ./
RUN cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_CUDA_ARCHITECTURES="75;86;89" -DTORCH_CUDA_ARCH_LIST="7.5;8.6;8.9" -DCMAKE_PREFIX_PATH="$(python -c 'import torch; print(torch.utils.cmake_prefix_path)')" && cmake --build build --parallel 2
ENV PATH="/opt/forge/build:/opt/forge:${PATH}" PYTHONDONTWRITEBYTECODE=1 FORGE_REPORT_DIR=/reports
COPY forge-interpolate worker.py export_model.py benchmark.py ./
ENTRYPOINT ["forge-interpolate"]
