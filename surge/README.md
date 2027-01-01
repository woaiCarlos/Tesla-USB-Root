# Tesla App 功能解锁 Surge 模块

将 `tesla_flags.js` 对 Tesla App 的 `app_config` / `vehicle_data` 响应改写封装成 Surge 模块。

## 安装

在 Surge 中打开 **模块 → 从 URL 安装**，粘贴：

```text
https://raw.githubusercontent.com/Kaiser-DMr/Tesla-USB-Root/main/surge/tesla_flags.sgmodule
```

然后在 Surge 中启用该模块和 **MITM**（HTTPS 解密），并按 Surge 提示安装/信任证书。模块只对以下两个 Tesla API 主机生效：

- `owner-api.vn.cloud.tesla.cn`

## 作用

- `/api/1/users/app_config`：修改 `user_toggles` / `vehicle_toggles` 中的 `fsdStatistics`、`fsdAgreementEnabled`、`enableFsdReferral`、`enableReferralLoyaltyEntry` 开关；
- `/api/1/vehicles/*/vehicle_data`：
  - 修改 JSON `vehicle_config` 中的 `sentry_preview_supported`、`webcam_supported`；
  - 修改 protobuf `vehicle_data` 中的 `webcamSupported`、`sentryPreviewSupported`、`mobileDashcamViewerVersion`、`isChinaVehicle`、`webcamAvailable`、`mobileDashcamViewerEnabled`、`fsdAppSupported` 以及 `featureBitmaskList` 的相关位。

## 说明

- 这是对 App 网络响应的客户端改写，不修改车机固件；仅用于自有账号与授权设备的安全研究。
- 字段编号基于 `TeslaV4Unreal 4.64.1 (Hermes v96)`，Tesla App 更新后字段可能变化。
- 模块中的 `script-path` 指向 `mymolasses/teslalab` 的 `docs/loon/tesla_flags.js`，`timeout=10`、`requires-body=true` 已转换为 Surge 的 `requires-body=1` / `timeout=10`；本仓库 `surge/tesla_flags.js` 保留为同内容副本，方便自行改成本地地址。
