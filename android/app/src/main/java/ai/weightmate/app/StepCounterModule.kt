package ai.weightmate.app

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

/**
 * Raw access to Sensor.TYPE_STEP_COUNTER.
 *
 * expo-sensors' getStepCountAsync throws NotImplemented on Android, and its
 * watchStepCount only exposes a delta since subscription. This module hands JS the
 * raw counter (steps since boot); the JS side keeps a per-day baseline so "today"
 * survives app restarts. Requires ACTIVITY_RECOGNITION on API 29+.
 */
class StepCounterModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), SensorEventListener {

    private val sensorManager =
        reactContext.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val sensor: Sensor? = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)
    private val mainHandler = Handler(Looper.getMainLooper())

    private var watching = false
    private var listening = false
    private var lastValue: Double? = null
    private var pendingPromise: Promise? = null
    @Volatile
    private var pendingTimeout: Runnable? = null

    override fun getName() = "StepCounter"

    @ReactMethod
    fun isAvailable(promise: Promise) {
        promise.resolve(sensor != null)
    }

    @ReactMethod
    fun getCurrentSteps(promise: Promise) {
        val s = sensor ?: run {
            promise.reject("E_NO_SENSOR", "This device has no step counter sensor")
            return
        }

        // Already listening and we have a fresh value.
        if (listening) {
            val cached = lastValue
            if (cached != null) {
                promise.resolve(cached)
                return
            }
        }

        pendingPromise = promise
        if (!listening) {
            listening = sensorManager.registerListener(this, s, SensorManager.SENSOR_DELAY_NORMAL)
        }
        if (!listening) {
            pendingPromise = null
            promise.reject("E_SENSOR_REGISTER", "Could not register step counter listener")
            return
        }

        val timeout = Runnable {
            val p = pendingPromise ?: return@Runnable
            pendingPromise = null
            if (!watching) {
                sensorManager.unregisterListener(this)
                listening = false
            }
            p.reject("E_TIMEOUT", "Step counter did not report within 3s")
        }
        pendingTimeout = timeout
        mainHandler.postDelayed(timeout, 3000)
    }

    @ReactMethod
    fun startWatching() {
        val s = sensor ?: return
        watching = true
        if (!listening) {
            listening = sensorManager.registerListener(this, s, SensorManager.SENSOR_DELAY_NORMAL)
        }
    }

    @ReactMethod
    fun stopWatching() {
        watching = false
        if (pendingPromise == null) {
            sensorManager.unregisterListener(this)
            listening = false
        }
    }

    // Required by NativeEventEmitter's contract, otherwise RN logs a warning.
    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Int) {}

    override fun onSensorChanged(event: SensorEvent?) {
        val value = event?.values?.firstOrNull()?.toDouble() ?: return
        lastValue = value

        pendingPromise?.let { p ->
            pendingPromise = null
            pendingTimeout?.let { mainHandler.removeCallbacks(it) }
            p.resolve(value)
        }

        if (watching) {
            val payload = Arguments.createMap().apply { putDouble("steps", value) }
            reactApplicationContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("stepCounterUpdate", payload)
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
}
